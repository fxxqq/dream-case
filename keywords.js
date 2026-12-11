// ============================================================
// 作品关键词（搜索标签）
// ============================================================
// 一件作品 0-6 个词，每个 ≤12 字。两处用途：
//   1) 站内搜索：搜这个词能搜到作品（server.js 的 SEARCH_FIELDS 里权重 6，仅次于标题）
//   2) 作品详情页的「关键词」胶囊：点一下直接进搜索结果
//
// 自动生成**只走本地规则**（不调 AI、不花钱、毫秒级）：标题分词 + 领域词表命中。
// 这么选的理由：LLM 会顺手编出原文里没有的功能词（「支持多端同步」这种），
// 而关键词是要给搜索用的，编出来的词等于把「搜不到」变成「搜得到假的」。
// 规则版召回没那么全，但每个词都真在标题 / 简介 / 分类里出现过，作者改起来也有据可依。
//
// 纯函数，不依赖 server.js 里的任何东西 —— 迁移脚本、测试脚本都直接 require 这个文件。

const KW_MAX = 6;
const KW_LEN = 12;

// 领域词表：产品类型 / 使用场景 / 常见功能。命中即入候选。
// 只收「用户真会拿它当搜索词」的词，避开「作品 / 工具 / 平台 / 支持 / 功能」这类
// 几乎每件作品都有的泛词 —— 收到关键词里等于把搜索稀释成噪音。
const KW_LEXICON = `
待办 清单 记事 笔记 备忘 日历 日程 提醒 番茄钟 计时 打卡 习惯 时间管理 剪贴板 截图 速记
文件管理 网盘 压缩 解压 搜索 自动化 快捷指令 浏览器插件 扩展程序 书签 密码 输入法
表格 文档 简历 邮件 日程 会议 协同 白板 看板 项目管理 思维导图 流程图 字体 图标
翻译 词典 英语 背单词 单词 题库 刷题 错题 课程 学习 记忆 阅读 书单 考研 数学 育儿
写作 文案 排版 长文 博客 公众号 排版工具 海报 设计 配图 图片 图片处理 抠图
视频 剪辑 字幕 音频 播客 音乐 壁纸 表情包 头像 配色 取色 logo 摄影 修图 白噪音
ai 人工智能 大模型 chatgpt 提示词 生图 生视频 语音 语音识别 ocr 文字识别 转录
记账 账单 账本 理财 股票 基金 记账本 天气 菜谱 做饭 饮食 健身 运动 跑步 骑行 睡眠
喝水 减脂 体重 体检 医疗 用药 旅行 地图 导航 酒店 机票 快递 购物 比价 优惠券
二手 租房 装修 宠物 穿搭 收纳 家居 母婴 养老 汽车 停车 加油
游戏 小游戏 独立游戏 小说 漫画 桌游 剧本杀 影视 追剧 动漫 抽奖 投票 问卷 报名
社区 论坛 聊天 匿名 交友 情侣 家庭 团队 群聊 通讯录 日历共享
开源 github api sdk 调试 部署 命令行 正则 json 爬虫 数据库 服务器 监控 日志
性能 测试 代码 git 容器 建站 cms 低代码 无代码 组件库
收款 发票 报销 合同 法律 招聘 面试 offer 工资 社保
小程序 公众号 h5 落地页 官网 个人站 作品集 导航站 工具箱 浏览器主页
英文 翻译器 背单词 效率 极简 离线 无广告 免费 开源项目
`.trim().split(/\s+/).filter((w, i, a) => w && a.indexOf(w) === i);

// 标题切分：中英文标点 + 常见分隔符（「拾光清单 - 帮人整理待办」这种「名字 - 说明」结构很常见）
const KW_SPLIT = /[\s\-_|·、，,。/.()（）【】\[\]：:；;！!？?"'“”‘’—~～+&]+/;
// 含这些虚词的片段不像「词」，多半是半句话，丢掉
const KW_STOP = /[的了是我你他吗呢吧啊]/;

// 英文 / 技术词按词边界匹配，避免 ai 命中 detail、api 命中 rapido 这类乌龙；
// 中文按子串匹配（中文没有空格分词，子串命中就是正确语义）
const asciiRe = new Map();
function hasWord(hay, word) {
  const w = String(word || '');
  if (!w) return false;
  if (!/^[\x20-\x7e]+$/.test(w)) return hay.includes(w.toLowerCase());
  let re = asciiRe.get(w);
  if (!re) {
    re = new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)', 'i');
    asciiRe.set(w, re);
  }
  return re.test(hay);
}
function countOccur(hay, word, cap) {
  const w = String(word || '').toLowerCase();
  if (!w) return 0;
  let n = 0, i = 0;
  while (n < cap) {
    const at = hay.indexOf(w, i);
    if (at === -1) break;
    n++;
    i = at + w.length;
  }
  return n;
}

// 作者提交的关键词：数组 / JSON 字符串 / 逗号顿号空格分隔都能收，统一清洗成干净数组
function sanitizeKeywords(v) {
  let arr = [];
  if (Array.isArray(v)) arr = v;
  else if (typeof v === 'string') {
    const s = v.trim();
    // 表单传的是 JSON 字符串（"[]" 表示作者清空了，必须解析成空数组，
    // 不能因为「解析出来是空」就退回按分隔符切 —— 那样 "[]" 会变成一个叫 [] 的关键词）
    let parsed = false;
    if (s.charAt(0) === '[') {
      try {
        const j = JSON.parse(s);
        if (Array.isArray(j)) { arr = j; parsed = true; }
      } catch { /* 不是合法 JSON，按分隔符切 */ }
    }
    if (!parsed) arr = s.split(/[,，、\s]+/);
  }
  const out = [];
  for (const x of arr) {
    const k = String(x == null ? '' : x)
      .replace(/<[^>]*>/g, '')            // 先剥标签再删残留的尖括号，避免 <b>记账</b> 变成 b记账/b
      .replace(/[<>"'`\\\r\n\t]/g, '')   // 会被拼进 HTML / meta，去掉能破坏结构的东西
      .replace(/^[#\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, KW_LEN);
    if (k.length < 2) continue;          // 单个字当搜索词没意义，也和自动生成的口径对齐
    const low = k.toLowerCase();
    if (out.some(o => o.toLowerCase() === low)) continue;
    if (out.length >= KW_MAX) break;
    out.push(k);
  }
  return out;
}

// 英文词条保留原文大小写：词表里存的是 ai，页面上要显示 AI 才像人写的
function displayOf(hayRaw, word) {
  if (!/^[\x20-\x7e]+$/.test(word)) return word;
  const i = hayRaw.toLowerCase().indexOf(word.toLowerCase());
  if (i === -1) return word;
  const got = hayRaw.slice(i, i + word.length);
  return /^[\x20-\x7e]+$/.test(got) ? got : word;
}

// 自动生成：标题分段 + 标题里的英文词 + 领域词表命中，最多 6 个
function autoKeywords(input) {
  const src = input || {};
  const title = String(src.title || '').trim();
  const prompt = String(src.prompt || '');
  const cats = (Array.isArray(src.categories) ? src.categories : []).filter(Boolean);
  const types = (Array.isArray(src.types) ? src.types : []).filter(Boolean);

  const rawHay = [title, prompt, cats.join(' '), types.join(' ')].join(' ');
  const hay = rawHay.toLowerCase();
  const titleLow = title.toLowerCase();
  const out = [];
  // 互相包含的只留短的：「记账」比「记账本」好搜（搜索是字段 includes 关键词）
  const push = kw => {
    const k = String(kw || '').replace(/\s+/g, ' ').trim().slice(0, KW_LEN);
    if (!k || k.length < 2) return;
    const low = k.toLowerCase();
    const same = out.findIndex(o => o.toLowerCase() === low);
    if (same !== -1) return;
    const wrap = out.findIndex(o => o.toLowerCase().includes(low) || low.includes(o.toLowerCase()));
    if (wrap !== -1) { if (low.length < out[wrap].length) out[wrap] = k; return; }
    if (out.length >= KW_MAX) return;
    out.push(k);
  };

  // 1) 多段标题里的分段（名字 - 说明 / 名字｜说明），跳过「等于整个标题」的和像半句话的
  const segs = title.split(KW_SPLIT).map(s => s.trim()).filter(Boolean);
  if (segs.length > 1) {
    segs.forEach(s => {
      if (s === title || s.length < 2 || s.length > 8) return;
      if (KW_STOP.test(s)) return;
      push(s);
    });
  }
  // 2) 标题里的英文 / 技术词：ChatGPT、Markdown、iOS 这类搜的人很多
  //    （等于整个标题的词跳过 —— 标题本来就以最高权重参与搜索，别白占一个坑）
  (title.match(/[A-Za-z][A-Za-z0-9.+#]{1,15}/g) || []).forEach(s => {
    if (s.toLowerCase() !== titleLow) push(s);
  });

  // 3) 领域词表：标题里出现过的排前面，同一个词出现次数多的也往前
  const hits = [];
  KW_LEXICON.forEach((w, i) => {
    if (!hasWord(hay, w)) return;
    const inTitle = hasWord(titleLow, w);
    const n = Math.min(3, countOccur(hay, w, 3));
    hits.push({ w, s: (inTitle ? 3 : 0) + n, i });
  });
  hits.sort((a, b) => b.s - a.s || a.i - b.i).forEach(h => push(displayOf(rawHay, h.w)));

  return out.slice(0, KW_MAX);
}

// ============================================================
// 受控标签词表 + 新词闸门（2026-12-09）
// ============================================================
// 背景：作品关键词是标签广场（/tags、/tag/:key）唯一的来源。谁都能填任何词，
// 结果全站长出 2103 个词、83% 只被一件作品用过，广场被长尾空壳标签稀释成噪音。
// 根治办法不是「隔几个月人工重打一遍存量」，而是给入口加闸：
//   词表内的词 → 直接生效；
//   词表外的新词 → 记进待审池，暂不进广场（作品详情页照常显示、搜索照常命中），
//                   站长在后台点一下「通过」才转正。
// 这样新词「进得来但不生效」，不处理就等于全部拦截，零日常维护成本。
//
// 为什么分两张表：
//   KW_LEXICON —— 搜索词表，宽。含「效率 / 免费 / 开源」这类泛词：作者搜「免费」
//                  确实可能想找免费作品，搜索要用它，不能删。
//   KW_CANON   —— 标签词表，窄。只收具体功能 / 场景词（记账、字幕、刷题）。
//                  泛词做聚合没意义（几乎每件都能贴），全站在广场看「效率」毫无信息量。
//
// 判定顺序：精选词 → 官方词 → 剥掉「工具/助手/App」这类后缀再判 → 唯一包含匹配。
// 全不命中才算新词。绝不因为「词表里没有」就丢掉作者写的词——那等于让人白写。

// 泛词（属性词）：能当搜索词，但当标签没聚合价值，不进 KW_CANON
// 注意：形态 / 平台词（小程序、Mac、Windows）不在这里——站长 2026-12-10 明确说「形态也是正常标签」，
// 它们走下面的 KW_SHAPE，照样进广场。这里只留「谁都贴得上、贴了也不区分」的属性词。
// 2026-12-10 站长：报名 / JSON / PWA 是空壳入口（各 2-3 件作品、0 人关注），撤出广场但保留为搜索词。
// 放这里 = 合法但不精选：详情页关键词胶囊照常显示、搜索照常命中、不进待审池，
// 只是广场 tagSquareOk 的 canon 为 false，不再占坑。PWA 还需从 KW_SHAPE 移除（形态词豁免泛词过滤）。
const KW_GENERIC = new Set(`ai 效率 生产力 独立开发 免费 极简 无广告 本地 离线 技术 工具 应用
效率工具 生活助手 网页应用 网站 app 应用 ios android 安卓 mac windows macos iphone ipad apple linux
桌面 桌面软件 客户端 插件 扩展 工具箱 个人站 作品集 导航站 落地页 h5 小程序 浏览器
设计工具 编程 程序员 前端 后端 全栈 私有化 自建 出海 多端 跨平台
个性化 企业 团队 分享 购物 社交 生活 智能 ai工具 ai助手 web 软件 平台
to the and for with 免费领 一键 在线 高性能 轻量 简单 易用 aigc agent 智能体
报名 json pwa`.trim().split(/\s+/));

// 形态 / 平台词（2026-12-10 站长口径：作品长什么样是正常标签，小程序、Mac 都该有入口）。
// KW_GENERIC 里同时装着「形态词」和「属性词」，这里挑出形态那一半重新放进精选表；
// 属性词（免费 / 效率 / 生产力 / 离线）继续不进广场，只做搜索词。
// 注意：只收「作品是什么形态 / 跑在什么平台」。「团队 / 企业」这种组织词不收——
// 站在广场看「团队」5 件作品，点进去谁跟团队有关全靠猜，纯噪音（2026-12-10 站长否掉）。
// 2026-12-10：PWA 从这里移走（形态词对泛词过滤有豁免，留在 KW_SHAPE 会顶掉 KW_GENERIC 的撤下），
// 现按站长口径撤出广场、只做搜索词；小程序 / H5 / 网站 等其余形态词照常保留。
const KW_SHAPE = `小程序 网页应用 网站 H5 桌面软件 客户端 浏览器插件 扩展程序
Mac Windows macOS iOS 安卓 iPhone iPad Apple Linux CLI 命令行`.trim().split(/\s+/).filter(Boolean);
const KW_SHAPE_LOW = new Set(KW_SHAPE.map(w => w.toLowerCase()));

// 形态 / 分类 / 场景三个结构化维度的词（2026-12-10 站长：这三个维度也要生成标签）。
// 它们来自作品的 types / categories / sceneNames 字段，此前只在筛选下拉里出现，从不进 /tags。
// 加进精选表让 tagSquareOk 放行；和形态词一样豁免 KW_GENERIC 过滤（Web/Android 等本身就在泛词表里）。
// 为什么单列一张表：和 KW_CANON_EXTRA 的「具体功能词」分开维护，避免维度值增减时误伤功能词。
const KW_DIMENSION = `Web 小程序 macOS Windows Android iOS Linux CLI 命令行 浏览器插件 API 机器人
职场办公 内容创作 娱乐游戏 编程开发 居家生活 学习充电 休闲放松 发现好站 求职应聘 阅读资讯 兴趣社区 旅行户外 投资理财
做内容 上班干活 歇一会儿 过日子 陪孩子`.trim().split(/\s+/).filter(Boolean);
const KW_DIMENSION_LOW = new Set(KW_DIMENSION.map(w => w.toLowerCase()));

// 主题词（领域 / 人群 / 用途轴）：和「记账 / 字幕」这种具体功能词不同，
// 它衡量的是「这件作品属于哪一类」，恰恰是逛广场的人最常用的入口——
// 按「人工智能」看全站 AI 作品、按「开源」筛开源件、按「招聘」找求职工具。
// 所以它们必须进精选表（否则作者一写就被当怪词），但排位在具体词之后，
// 别让一件作品 6 个位置全被「人工智能 + 效率 + 开发者工具」这种大词吃掉（2026-12-09 站长纠正）。
const KW_TOPIC = `
人工智能 开发者工具 开发工具 社交媒体 社交媒体工具 旅行 旅游 开源 教育 学习教育 健康 理财 金融
求职 招聘 摄影 视频 音频 设计 游戏 音乐 阅读 写作 办公 电商 数据 安全
学生 老师 亲子 母婴 宠物 美食 健身 运动 医疗 法律 汽车 房产 装修 穿搭 美妆 家居
`.trim().split(/\s+/).filter(Boolean);

// 精选标签词：在原官方词表之外补的具体功能 / 场景词（来源：全站作品简介人工过了一遍）
const KW_CANON_EXTRA = `
刷题 题库 错题本 单词卡 背单词 打卡 习惯养成 复盘 日记 心情 专注 冥想 番茄钟
招聘 求职 岗位 简历制作 面试辅导 招聘信息 面试
电台 听书 有声书 锁屏 壁纸 主题 美化 配图 图片处理 抠图 修图 摄影 表情包 头像 配色 取色 logo 字体 图标
剪辑 字幕 音频 播客 音乐 铃声 视频 直播 录屏 投屏 配音 转写 转录 OCR 文字识别
翻译 词典 英语 日语 韩语 小语种 写作 文案 排版 博客 公众号 长文 Markdown PPT
记账 账单 账本 理财 股票 基金 报销 发票 合同 工资 社保 公积金 税务
待办 清单 笔记 备忘 日历 日程 提醒 计时 时间管理 剪贴板 截图 速记 文件管理 网盘 压缩 解压 搜索 自动化 快捷指令 密码 输入法
表格 文档 邮件 会议 协同 白板 看板 项目管理 思维导图 流程图 知识库 素材库
地图 导航 旅行 出行 酒店 机票 火车 快递 购物 比价 优惠券 二手 租房 装修 停车
健身 运动 跑步 骑行 瑜伽 睡眠 减肥 体重 饮食 菜谱 做饭 美食 医疗 用药 喝水
宠物 猫 狗 亲子 儿童 学生 老师 育儿 穿搭 美妆 护肤 收纳 家居 母婴 养老
游戏 小游戏 独立游戏 解谜 卡牌 塔防 放置 像素 2D 3D 桌游 剧本杀 小说 漫画 影视 追剧 动漫
社区 论坛 聊天 匿名 交友 情侣 家庭 群聊 通讯录 投票 问卷 抽奖 报名
github API SDK 调试 部署 命令行 正则 JSON 爬虫 数据库 服务器 监控 日志 性能 测试 Git 容器 建站 CMS 低代码 无代码 组件库
收款 支付 电商 跨境 数据采集 自动化办公 工作流 数字人 生图 生视频 大模型 提示词
敏感词 星盘 玄学 星座 足彩 足球 彩票 书画 水墨画 五子棋 象棋 围棋 钓鱼 木鱼 相册
红信封 祝福 留言 动画 涂鸦 画板 手绘 水彩 生成式 换装 试穿 头像制作 表情包制作
扫码 订单 质检 库存 发货 收银 点单 排班 考勤 报修 工单 巡检 审批 客户 会员 客服 售后 仓储 物流 采购 对账
SQL python nodejs wifi 局域网 远程控制 云同步 定时 时间追踪
PDF Excel Rust Docker RSS
`.trim().split(/\s+/).filter(Boolean);

// 精选标签词表 = 官方词表 + 形态词 + 补充词 + 主题词，刨掉属性泛词；保留首次出现的大小写写法
// 主题词排在最后：同分时具体词优先被挑中，主题词只在「这一档没人占」时补位。
const KW_CANON = (() => {
  const out = [], seen = new Set();
  [...KW_CANON_EXTRA, ...KW_SHAPE, ...KW_DIMENSION, ...KW_LEXICON, ...KW_TOPIC].forEach(w => {
    const s = String(w || '').trim();
    const low = s.toLowerCase();
    if (s.length < 2 || s.length > KW_LEN) return;
    if (seen.has(low)) return;
    if (KW_GENERIC.has(low) && !KW_SHAPE_LOW.has(low) && !KW_DIMENSION_LOW.has(low)) return;   // 属性泛词不进精选表；形态词、维度词放行
    seen.add(low);
    out.push(s);
  });
  return out;
})();

const KW_CANON_BY_LOW = new Map();
KW_CANON.forEach(w => { const l = w.toLowerCase(); if (!KW_CANON_BY_LOW.has(l)) KW_CANON_BY_LOW.set(l, w); });
// 合法词库 = 两张词表 + 泛词表：泛词（免费 / 开源 / 网页应用）也算合法，
// 只是不进「精选优先」，广场里自然沉底。不然作者写个「网页应用」就被丢进待审队列，
// 站长天天看到的都是这种废话，真正的怪词反被淹没。
const KW_LEGAL_BY_LOW = new Map();
[...KW_LEXICON, ...KW_CANON, ...Array.from(KW_GENERIC)].forEach(w => {
  const s = String(w || '').trim(); const l = s.toLowerCase();
  if (l && !KW_LEGAL_BY_LOW.has(l)) KW_LEGAL_BY_LOW.set(l, s);
});

// 「记账工具」「AI 写作助手」这类带产品后缀的写法，剥掉后缀再判一次
const KW_SUFFIX = /(小工具|工具|助手|软件|app|平台|神器|系统|服务|应用)$/i;

// 同义别名：同一个概念只留一个标签名，否则「开发工具」和「开发者工具」会各聚合一半作品，
// 广场里出现两个意思一样的入口（2026-12-09 实测 47 件 vs 66 件）。
// 只做「合并到规范名」，不顺带扩大词表——别名本身不算新词，不会进待审。
const KW_ALIAS = {
  '开发工具': '开发者工具',
  '程序员': '开发者工具',
  '社交媒体工具': '社交媒体',
  '社交': '社交媒体',
  '人工智能工具': '人工智能',
  'ai': '人工智能',
  'ai工具': '人工智能',
  'ai助手': '人工智能',
  // 2026-12-10：站长在广场里看到的「Image / Code / Game」和「图片 / 代码 / 游戏」是同一个东西，
  // 作者习惯写英文，聚合出来就变成两个各占一半的入口。英文一律并到中文那个词上。
  'image': '图片',
  'png': '图片',
  'svg': '图标',
  'code': '代码',
  'game': '游戏',
  'video': '视频',
  'music': '音乐',
  'photo': '摄影',
  'design': '设计',
  // 同一个平台别拆成中英两个入口：站是中文站，「安卓」比「Android」好认（2026-12-10）
  'android': '安卓',
  // AI 模型 / 产品名不单独成标签：Claude、GPT、Cursor 各挂一个，广场就成了模型名录，
  // 逛的人真正想筛的是「人工智能」这一类（2026-12-10）。
  'gpt': '人工智能',
  'claude': '人工智能',
  'claude code': '人工智能',
  'codex': '人工智能',
  'cursor': '人工智能',
  'deepseek': '人工智能',
  'mcp': '人工智能',
  // 形态字段里 types 存的是「cli 命令行工具」整串，别让它因含空格落到待审池；归到 CLI 这个入口
  'cli 命令行工具': 'CLI',
};

// 判断一个词属于哪一档。返回 null = 空词直接丢；否则 { name, legal, canon }
//   legal=true  → 词表内，直接生效（canon 表示是否在精选表里，前端可用于排序）
//   legal=false → 新词，进待审池
function canonTag(raw) {
  const s = String(raw == null ? '' : raw).replace(/\s+/g, ' ').replace(/^[#\s]+/, '').trim().slice(0, KW_LEN);
  if (s.length < 2) return null;
  // 2026-12-10：标题里的「100」「2.5」「21」这类纯数字碎片曾被当成标签挂进广场
  // （长度够 2 就放行）。词至少得有一个字母或汉字——否则一定不是题材词。
  if (!/[a-z\u4e00-\u9fa5]/i.test(s)) return null;
  if (/^https?:\/\//i.test(s) || s.includes('@')) return null;
  const low = s.toLowerCase();
  // 别名先归一：写「开发工具」的人，作品该挂到「开发者工具」那个标签下
  const alias = KW_ALIAS[low];
  if (alias && KW_CANON_BY_LOW.has(alias.toLowerCase())) {
    return { name: KW_CANON_BY_LOW.get(alias.toLowerCase()), legal: true, canon: true, from: s };
  }
  if (KW_CANON_BY_LOW.has(low)) return { name: KW_CANON_BY_LOW.get(low), legal: true, canon: true };
  if (KW_LEGAL_BY_LOW.has(low)) return { name: KW_LEGAL_BY_LOW.get(low), legal: true, canon: false };

  const stripped = low.replace(KW_SUFFIX, '').trim();
  if (stripped && stripped !== low && stripped.length >= 2) {
    if (KW_CANON_BY_LOW.has(stripped)) return { name: KW_CANON_BY_LOW.get(stripped), legal: true, canon: true };
    if (KW_LEGAL_BY_LOW.has(stripped)) return { name: KW_LEGAL_BY_LOW.get(stripped), legal: true, canon: false };
  }
  // 唯一包含匹配：「AI写作」里含「写作」，且词表里只有这一个能对上 → 归到它。
  // 有并列候选就放弃（「产品经理」同时含「产品」「经理」时不该替作者乱选）。
  // 先只看精选表：合法词库里还躺着「ai / 效率」这类泛词，「ai写作」会同时撞上 ai 和写作，
  // 只按长度判会并列放弃；精选表里没有泛词，先过一轮就能认出「写作」。
  const pickContained = table => {
    let best = '', tie = 0;
    table.forEach((_disp, w) => {
      if (w.length < 2 || !low.includes(w)) return;
      if (w.length > best.length) { best = w; tie = 1; }
      else if (w.length === best.length) tie++;
    });
    return best && tie === 1 ? best : '';
  };
  const hitCanon = pickContained(KW_CANON_BY_LOW) || pickContained(KW_LEGAL_BY_LOW);
  if (hitCanon) {
    const disp = KW_CANON_BY_LOW.get(hitCanon) || KW_LEGAL_BY_LOW.get(hitCanon);
    return { name: disp, legal: true, canon: KW_CANON_BY_LOW.has(hitCanon) };
  }
  return { name: s, legal: false, canon: false };
}

// 归类一组作者提交的词：保持原顺序、去重，返回
//   items  —— [{ from, name, legal, canon }]  归一后的最终词（写入用 name）
//   pending —— 新词名（要登记待审池）
//   aliased —— 被系统改过名的（from ≠ name），前端可提示「已归到 X」
function classifyKeywords(list) {
  const items = [], pending = [], aliased = [], seen = new Set();
  (Array.isArray(list) ? list : []).forEach(raw => {
    const c = canonTag(raw);
    if (!c) return;
    const key = c.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const from = String(raw == null ? '' : raw).trim();
    items.push({ from, name: c.name, legal: c.legal, canon: c.canon });
    if (!c.legal) pending.push(c.name);
    else if (from && from.toLowerCase() !== key && from !== c.name) aliased.push({ from, to: c.name });
  });
  return { items, pending, aliased };
}

// ============================================================
// 重点复核词（合规红线，不参与搜索、不进关键词胶囊）
// ============================================================
// 2026-11-18：代理 IP / 住宅代理 / 翻墙 / 科学上网 / 换网络环境这类服务，在境内没有电信业务
// 经营资质就对外提供属违法，站里一律不收——不管包装成「数据采集」「跨境电商」「广告验证」。
//
// 为什么不做成「敏感词直接拒」：这类词在正常作品里也会出现（修图工具讲「代理服务器」、
// 记账工具叫「代理记账」），一刀切会误杀。所以这里只输出「命中」，由调用方转人工重点看，
// 人再判断是「做这个服务」还是「提到这个词」。
//
// 匹配口径：一律子串、不区分大小写。英文不做词边界——真服务商的域名常把词拼在一起
// （trueproxies.com），加了边界反而漏；中文本来就没空格，子串即语义。
const WATCH_STRONG = [
  // 代理 IP / 换网络环境
  '代理IP', 'IP代理', '住宅IP', '住宅代理', '机房IP', '机房代理', '数据中心代理', '代理池',
  '独享IP', '纯净IP', '海外IP', '动态IP', '静态IP', '换IP', '秒拨', '单窗口单IP',
  '指纹浏览器', '防关联', '隐藏IP', '匿名上网',
  // 翻墙 / 加速
  '科学上网', '翻墙', '梯子', '网络加速器', '游戏加速器',
  // 英文 / 工具名（小写比对）。residential / datacenter 是给英文投稿兜底的：
  // CCRent 这类「租一台挂境外住宅 IP 的机器」的文案全英文，没有这两个词会漏过自动预筛
  'proxy', 'proxies', 'socks5', 'socks4', 'shadowsocks', 'v2ray', 'vpn', 'openvpn', 'wireguard',
  'residential', 'datacenter'
];

// 弱信号词：单说「代理」太常见，先剃掉这些固定搭配再判
const WATCH_WEAK = ['代理'];
const WATCH_WEAK_BENIGN = /代理(记账|商|销售|律师|加盟|注册|开票|招聘|运营|服务商|公司|记账本)/g;

function watchHitsOf(text) {
  const raw = String(text || '');
  if (!raw) return [];
  const s = raw.toLowerCase();
  const hits = [];
  WATCH_STRONG.forEach(w => { if (s.includes(w.toLowerCase())) hits.push(w); });
  const weakHay = s.replace(WATCH_WEAK_BENIGN, ' ');
  WATCH_WEAK.forEach(w => { if (weakHay.includes(w)) hits.push(w); });
  // 只留最具体的那个：「代理IP」命中时不用再报一次「代理」，「openvpn」也不用再报「vpn」
  return hits.filter((w, i) => {
    const lw = w.toLowerCase();
    if (hits.findIndex(x => x.toLowerCase() === lw) !== i) return false;          // 完全重复
    return !hits.some(o => o !== w && o.toLowerCase().includes(lw));             // 被更长的词覆盖
  });
}

module.exports = {
  KW_MAX, KW_LEN, KW_LEXICON, KW_CANON, KW_GENERIC, autoKeywords, sanitizeKeywords, hasWord, watchHitsOf,
  canonTag, classifyKeywords   // 2026-12-09 新词闸门：受控词表判定 + 归类；KW_GENERIC 供存量清理脚本判断泛词（2026-12-10）
};
