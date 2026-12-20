#!/usr/bin/env node
'use strict';
// 生成站内作品专题 content/topics.json
// 只纳入 status=approved 的已上线作品；待发布的作品要等它上线、重跑本脚本才会进来。
// 分类用内置关键词规则（稳、不花钱），专题文案交给智谱 glm-4-flash（免费额度）。
// 用法：node gen-topics.js [--works data/works.json] [--use-ai-text]
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = __dirname;
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const WORKS = arg('--works', path.join(ROOT, 'data', 'works.json'));
// 文案默认用脚本里人工精修过的版本（站长要求别写 AI 腔）。--use-ai-text 才让智谱写文案。
const USE_AI_TEXT = process.argv.includes('--use-ai-text');
const OUT = path.join(ROOT, 'content', 'topics.json');

// 34 个专题：AI 打标那版 33 类全恢复，外加已上线的「AI 音乐与配音」。关键词从全站作品标签里长出来的，不是拍脑袋。
const THEMES = [
  { slug: 'ai-coding', title: 'AI 编程', kw: ['ai编程', 'ai 编程', 'cursor', 'copilot', 'claude code', 'claude-code', '编程助手', '代码生成', '代码审查', 'ai写代码', 'ai 写代码', 'vibe coding', 'codex', '编程搭子', '智能编程'] },
  { slug: 'ai-image', title: 'AI 绘图与修图', kw: ['ai绘画', 'ai 绘画', 'ai生图', 'ai 生图', '文生图', '图生图', 'ai绘图', 'ai修图', 'ai写真', 'ai图像', 'ai 图像', '即梦', 'midjourney', 'stable diffusion', '生图'] },
  { slug: 'ai-video', title: 'AI 视频与短剧', kw: ['ai视频', 'ai 视频', '生视频', '文生视频', '图生视频', '数字人', '漫剧', '短剧', 'ai短剧', '视频生成', '视频模型'] },
  { slug: 'ai-writing', title: 'AI 写作与论文', kw: ['ai写作', 'ai 写作', 'ai文案', 'ai小说', '论文', '润色', '降重', 'ai写作工具', '文案生成', '小说生成', 'ai写文章'] },
  { slug: 'ai-office', title: 'AI 办公与会议', kw: ['ai ppt', 'aippt', 'ai办公', 'ai文档', 'ai表格', 'ai会议', '会议纪要', 'ai演示', 'ai总结', 'ai思维导图'] },
  { slug: 'ai-assistant', title: 'AI 搜索与问答', kw: ['ai搜索', 'ai 搜索', 'ai问答', 'ai聊天', 'ai对话', 'ai助手', '智能问答', '知识问答', 'ai翻译', 'ai面试', 'ai家教', 'ai学习', 'chatgpt', '聊天机器人', 'ai客服'] },
  { slug: 'ai-agent', title: 'AI Agent 与工作流', kw: ['agent', '智能体', '工作流', 'mcp', '无代码', '提示词', '工作流自动化', '自动化', 'bot', '机器人', 'ai工作流', 'n8n', 'dify', 'coze'] },
  { slug: 'ai-audio', title: 'AI 音乐与配音', kw: ['ai音乐', 'ai配音', 'ai语音', '语音合成', '配音', '变声', '声音克隆', 'ai歌手', '音乐生成', 'tts'] },
  { slug: 'open-source', title: '开源与 GitHub', kw: ['开源', 'github', 'self-hosted', '自托管', '开源项目'] },
  { slug: 'dev-tools', title: '开发者工具', kw: ['开发者工具', 'ide', 'api调试', '接口调试', 'git', 'sql', '正则', '调试', '编辑器', '命令行', 'cli', '终端', 'postman', '代码片段', 'sdk', '测试工具', '日志'] },
  { slug: 'productivity', title: '效率与时间管理', kw: ['效率', '时间管理', '待办', '专注', '番茄钟', '习惯', '打卡', '团队协作', '项目管理', '协同', '日程', '清单', 'todolist', '计时', '甘特', '看板', '便签', '任务管理'] },
  { slug: 'design', title: '图片处理与设计', kw: ['图片处理', '修图', '抠图', '海报', '图标', '字体', '配色', '壁纸', '头像', '证件照', 'logo', '设计工具', '压缩图片', '图片压缩', '素材', 'svg', 'ui设计', 'figma', 'canva', '图片编辑'] },
  { slug: 'pdf-docs', title: 'PDF 与文档处理', kw: ['pdf', 'ocr', '格式转换', 'word', 'excel', '表格', '发票', '扫描', '文档转换', '文档处理', '电子签名'] },
  { slug: 'notes', title: '笔记与知识库', kw: ['笔记', '知识库', 'markdown', '双向链接', '双链', '脑图', '思维导图', '文档管理', 'obsidian', 'notion', 'flomo'] },
  { slug: 'hosting', title: '建站与部署', kw: ['建站', '部署', '服务器', 'docker', '容器', '域名', '运维', '宝塔', 'vercel', 'cdn', '云服务', '云服务器', 'nginx', '托管', '面板'] },
  { slug: 'video-edit', title: '视频剪辑与字幕', kw: ['剪辑', '字幕', '录屏', '转码', '视频压缩', '视频下载', '直播', '视频编辑', '配音工具', '提词器', '视频转'] },
  { slug: 'writing-layout', title: '写作与排版', kw: ['公众号排版', '排版工具', '排版', '博客', '自媒体', '写作工具', 'markdown编辑器', '小红书', '推文', '文章', '内容创作'] },
  { slug: 'reading', title: '阅读与书籍', kw: ['阅读器', '电子书', '书单', '漫画', 'rss', '听书', '有声书', '小说阅读', '书籍', '读书', '阅读'] },
  { slug: 'audio-music', title: '音频与音乐', kw: ['音乐', '播客', '电台', '配音', '语音合成', '音频', '播放器', '变声', '降噪', '乐器', '录音', 'tts', '音乐播放'] },
  { slug: 'education', title: '学习与考试', kw: ['题库', '刷题', '背单词', '课程', '在线教育', '数学', '语言学习', '错题', '网课', '教资', '考研', '四六级', '公务员', '考公', '驾照', '单词', '学习'] },
  { slug: 'games', title: '游戏与休闲', kw: ['游戏', '小游戏', '独立游戏', '解谜', '休闲益智', '象棋', '五子棋', '放置', '角色扮演', '塔防', '卡牌', '模拟器', '街机', '怀旧游戏', '像素游戏', '音游', '休闲'] },
  { slug: 'finance', title: '记账与理财', kw: ['记账', '预算', '账本', '账单', '投资', '股票', '基金', '理财', '财务', '报税', '发票管理', '收支'] },
  { slug: 'health', title: '健康与生活', kw: ['健身', '运动', '睡眠', '冥想', '饮食', '菜谱', '食谱', '做饭', '喝水', '体重', '医疗', '宠物', '健康', '天气', '瑜伽', '跑步', '卡路里'] },
  { slug: 'travel', title: '旅行与地图', kw: ['旅行', '旅游', '攻略', '地图', '导航', '行程', '景点', '出行', '地铁', '公交', '机票', '酒店'] },
  { slug: 'career', title: '求职与职场', kw: ['简历', '面试', '求职', '招聘', '岗位', '职场', 'offer', '内推', '求职信', '失业', '薪资'] },
  { slug: 'social', title: '社交与社区', kw: ['社交', '社区', '论坛', '聊天室', '匿名', '树洞', '交友', '投票', '贴吧', '圈子', '留言', '评论区'] },
  { slug: 'shopping', title: '电商与购物', kw: ['电商', '购物', '比价', '优惠', '会员', '跨境', '订单', '收款', '返利', '导购', '折扣', '商品', '闲鱼', '淘宝'] },
  { slug: 'privacy', title: '隐私与安全', kw: ['密码', '加密', '安全', '脱敏', '水印', '隐私', '防爬', '漏洞', '防火墙', '密钥', '去水印', '隐私保护'] },
  { slug: 'file-manager', title: '文件管理', kw: ['文件管理', '网盘', '文件传输', '局域网', '压缩', '解压', '重命名', '云同步', '下载器', '重复文件', '文件整理', '文件互传', '批量处理'] },
  { slug: 'system-tools', title: '截图与系统工具', kw: ['截图', '剪贴板', '二维码', '扫码', '输入法', '系统清理', '桌面整理', '快捷启动', '卸载', '磁盘', '启动项', '驱动', '录屏工具', 'ocr识别', '长截图'] },
  { slug: 'kids', title: '亲子与儿童', kw: ['儿童', '亲子', '家庭', '绘本', '宝宝', '幼儿', '识字', '小学', '启蒙', '儿童教育'] },
  { slug: 'creative-3d', title: '3D 与创意', kw: ['3d', '建模', 'blender', '动画', '像素', '手绘', '生成器', '涂鸦', '绘画', '创意'] },
  { slug: 'browser-ext', title: '浏览器插件', kw: ['浏览器插件', 'chrome插件', '扩展程序', '油猴', 'tampermonkey', '浏览器扩展', '插件'] },
  { slug: 'mobile', title: '小程序与移动端', kw: ['小程序', '安卓', 'android', 'ios', '手机app', '移动端', 'harmony', '鸿蒙'] },
];

// AI 失败时的兜底文案，每专题一句，不写一样的套话
const DEF = {
  'ai-coding': { subtitle: 'AI 开始自己读仓库、改代码', summary: '不是补全括号那一级了。这批工具能读项目结构、跨文件改动、跑测试再自己修，挑哪个主要看你想要它多自主。', tags: ['AI 编程', 'Agent', 'IDE', '代码助手'] },
  'ai-image': { subtitle: '出图、修图、改图，一条龙', summary: '从一句话生成图，到把已有图片改干净，这批工具覆盖的是「图片要能用」这条链上的各个环节。', tags: ['AI 生图', '修图', '写真', '设计'] },
  'ai-video': { subtitle: '把想法变成能动起来的画面', summary: '文生视频、图生视频、数字人口播、短剧生成，挑的是那些产出能直接拿去用的，不是只看 demo。', tags: ['AI 视频', '数字人', '短剧', '视频生成'] },
  'ai-writing': { subtitle: '写长文、改稿子、过查重', summary: '从起稿到润色降重，这批工具盯着的是「写出来能不能交」这件事，论文和长文场景尤其多。', tags: ['AI 写作', '论文', '润色', '文案'] },
  'ai-office': { subtitle: 'PPT、会议、表格这些杂活', summary: '通用聊天谁都会开，这批是把 AI 塞进具体办公环节的：出演示稿、记会议、整理表格，产出能直接用。', tags: ['AI PPT', '会议纪要', 'AI 办公', '文档'] },
  'ai-assistant': { subtitle: '找答案、问问题、陪你练', summary: '从联网搜索到知识问答，再到陪练和学习助手，这批工具都在解决「有个问题想尽快搞清楚」。', tags: ['AI 搜索', '问答', '助手', '翻译'] },
  'ai-agent': { subtitle: '让 AI 自己把活干完', summary: 'Agent、工作流、MCP、无代码自动化。这批的共同点是：你给个目标，它自己拆步骤、调工具、跑到底。', tags: ['Agent', '工作流', 'MCP', '自动化'] },
  'ai-audio': { subtitle: '配音、作曲、克隆声音', summary: '语音合成、AI 配音、音乐生成、声音克隆——这批解决的是「音频要能听、能用」，不是玩具。', tags: ['AI 配音', '语音合成', '音乐', '变声'] },
  'open-source': { subtitle: '能自己掌控的开源好东西', summary: 'GitHub 上那些真有人维护、能自托管的开源项目，不追星，只看能不能落到自己的机器上。', tags: ['开源', 'GitHub', '自托管'] },
  'dev-tools': { subtitle: '天天在用的开发周边', summary: '编辑器之外真正天天碰的：调接口、跑容器、看数据库、查编码、开终端，每件都能替掉一段重复劳动。', tags: ['开发工具', 'CLI', 'API 调试', '终端'] },
  'productivity': { subtitle: '把时间和事理顺的小工具', summary: '待办、专注、番茄钟、日程、看板。共同点是装上以后少忘事、少开会，节奏自己能掌握。', tags: ['效率', '待办', '专注', '时间管理'] },
  'design': { subtitle: '图片和设计的具体环节', summary: '避开花哨的，挑的是能解决某个具体环节的：抠图、配色、图标、壁纸、证件照、图片压缩。', tags: ['设计', '图片处理', '抠图', '配色'] },
  'pdf-docs': { subtitle: '文档格式那些麻烦事', summary: 'PDF 转换、OCR 识别、表格提取、发票扫描——这些重复又费眼的活，交给工具做更快。', tags: ['PDF', 'OCR', '格式转换', '文档'] },
  'notes': { subtitle: '别让想法停在收藏夹', summary: '笔记软件没有最好，只有合不合你的提取习惯。这批按本地优先、双链白板、碎片收集分开挑。', tags: ['笔记', '知识库', 'Markdown', '双链'] },
  'hosting': { subtitle: '自己的东西自己托管', summary: '从买域名到把服务跑起来，这批工具覆盖建站、部署和容器那摊事。挑的时候看清楚自己要不要长期维护，别光图省钱。', tags: ['建站', '部署', 'Docker', '服务器'] },
  'video-edit': { subtitle: '剪片子、上字幕那些活', summary: '剪辑、加字幕、录屏、转码、压缩，这批工具各自啃一段。真要天天剪的还得上专业软件，偶尔处理一下的这些够用。', tags: ['视频剪辑', '字幕', '录屏', '转码'] },
  'writing-layout': { subtitle: '写完还得排得好看', summary: '公众号、小红书、博客各有各的排版规矩，手工调最费时间。这批工具管的是把文字变成能直接发出去的样子。', tags: ['排版', '公众号', '自媒体', '写作'] },
  'reading': { subtitle: '把书和文章读舒服', summary: '电子书、RSS、听书、漫画，这批工具解决的是阅读入口和体验。挑之前先看看它认什么格式、能不能导入自己的书。', tags: ['阅读器', '电子书', 'RSS', '听书'] },
  'audio-music': { subtitle: '听、录、剪音频的家伙', summary: '音乐、播客、录音、降噪、变声，这批工具覆盖音频的各个环节，有播放的也有处理的。跟 AI 配音那批放一起看更全。', tags: ['音频', '音乐', '播客', '录音'] },
  'education': { subtitle: '背、练、考一条线', summary: '背单词、刷题、错题本、网课，这批工具围着考试和自学转。功能是其次，关键是贴不贴你要考的那门，别贪多。', tags: ['学习', '刷题', '背单词', '考试'] },
  'games': { subtitle: '摸鱼五分钟的那种', summary: '独立游戏、解谜、怀旧街机、棋盘类，这批主打一个打开就能玩。适合歇口气，别指望它有多深的系统。', tags: ['小游戏', '独立游戏', '解谜', '休闲'] },
  'finance': { subtitle: '钱花哪了先记下来', summary: '记账、做预算、理账单，这批工具帮你把收支弄清楚。投资理财那类水很深，工具只管记和算，判断还得自己来。', tags: ['记账', '预算', '收支', '账本'] },
  'health': { subtitle: '身体和日常的琐碎记录', summary: '健身、睡眠、喝水、体重、菜谱，这批工具盯着日常里的数字和习惯。能不能坚持下来，比功能全不全更要紧。', tags: ['健康', '健身', '习惯', '生活'] },
  'travel': { subtitle: '出门前把路线理顺', summary: '行程、地图、公交地铁、机票酒店，这批工具围着出行转。离线能不能用、数据新不新，是挑的时候要看的。', tags: ['旅行', '地图', '导航', '行程'] },
  'career': { subtitle: '找工作那阵子的工具', summary: '简历、面试、找岗位，这批工具围着求职那几步转。简历模板挑干净的，面试准备别贪多，练透一两个就够。', tags: ['简历', '求职', '面试', '职场'] },
  'social': { subtitle: '找人说话的地方', summary: '论坛、聊天室、树洞、圈子，这批工具解决的是找个地方聊。氛围比功能重要，进去先看看里面都是什么人。', tags: ['社区', '论坛', '社交', '聊天室'] },
  'shopping': { subtitle: '买东西之外的那些工具', summary: '比价、优惠、导购、订单管理，这批围着购物转。做电商的看收款和订单，自己买的看比价和返利，分得挺清。', tags: ['比价', '购物', '优惠', '电商'] },
  'privacy': { subtitle: '别让自己的东西裸奔', summary: '密码管理、加密、去水印、防爬，这批工具管的是安全和隐私。涉密的自己留个心眼，别把敏感东西交给不明来源的服务。', tags: ['密码', '加密', '隐私', '安全'] },
  'file-manager': { subtitle: '文件多了就得有人管', summary: '网盘、互传、批量重命名、找重复文件，这批工具处理的是文件堆积之后的乱。真要长期存的，还是得挑个靠得住的同步方案。', tags: ['文件管理', '网盘', '传输', '批量处理'] },
  'system-tools': { subtitle: '顺手的小工具凑一堆', summary: '截图、剪贴板、二维码、快捷启动、磁盘清理，这批都是装上以后会天天碰的小东西。单个不显眼，凑齐了省不少事。', tags: ['截图', '剪贴板', '系统工具', '快捷启动'] },
  'kids': { subtitle: '给小孩用的那部分', summary: '绘本、识字、启蒙、儿童教育，这批工具是给家里小孩准备的。内容合不合适自家孩子，比功能多不多要紧。', tags: ['亲子', '儿童', '启蒙', '绘本'] },
  'creative-3d': { subtitle: '建模、动画和乱画', summary: '建模、动画、像素画、涂鸦，这批工具覆盖从正经 3D 到随手画。想认真做东西的看输出格式，随便玩玩的看上手快不快。', tags: ['3D', '建模', '动画', '手绘'] },
  'browser-ext': { subtitle: '给浏览器加点本事', summary: '油猴脚本、浏览器扩展，这批工具挂在浏览器上干活。装之前看清楚权限，来源不明的插件别乱装。', tags: ['浏览器插件', '油猴', '扩展', 'Chrome'] },
  'mobile': { subtitle: '手机端好用的那些', summary: '小程序、安卓、iOS、鸿蒙，这批是按平台挑的。同一件事手机和电脑上做法不一样，这里收的是在手机上更顺手的。', tags: ['小程序', '移动端', '安卓', 'iOS'] },
};

function getKey() {
  if (process.env.ZHIPU_KEY) return process.env.ZHIPU_KEY;
  const p = path.join(ROOT, '.workbuddy', 'secrets', 'zhipu-pocket-key.txt');
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim();
  return '';
}

function score(w) {
  const kw = (w.keywords || []).map(x => String(x).toLowerCase());
  const title = String(w.title || '').toLowerCase();
  const pos = String(w.positioning || w.problem || w.diff || '').toLowerCase();
  const out = {};
  THEMES.forEach((t, ti) => {
    let s = 0;
    for (const k of t.kw) { if (kw.includes(k)) s += 3; if (title.includes(k)) s += 2; if (pos.includes(k)) s += 1; }
    if (s >= 2) out[ti] = s;
  });
  return out;
}

function aiTexts(topics) {
  return new Promise(resolve => {
    const k = getKey();
    if (!k || !USE_AI_TEXT) return resolve(null);
    const payload = topics.map(t => ({ slug: t.slug, title: t.title, names: t.works.slice(0, 8).map(w => w.title) }));
    const body = JSON.stringify({
      model: 'glm-4-flash', temperature: 0.7, max_tokens: 2000,
      messages: [
        { role: 'system', content: '你是独立开发者工具站的专题编辑，写的是给真人看的栏目导语。给每个专题写 subtitle（副标题，12字以内）、summary（导语，60-90字）、tags（3-5个短标签）。\n写作文风，务必照着示例来：像真人论坛发言，不要「汇集多款」「助力提升」「赋能」「打造」这类套话，不要排比，不要对仗总结，不要加粗小标题，不要书面腔。直接说这批工具是干嘛的、适合谁、挑的时候看什么。\n示例：{"slug":"ai-coding","subtitle":"AI 开始自己读仓库、改代码","summary":"不是补全括号那一级了。这批工具能读项目结构、跨文件改动、跑测试再自己修，挑哪个主要看你想要它多自主。","tags":["AI 编程","Agent","IDE"]}\n示例：{"slug":"notes","subtitle":"别让想法停在收藏夹","summary":"笔记软件没有最好，只有合不合你的提取习惯。这批按本地优先、双链白板、碎片收集分开挑，都是有明确取舍的。","tags":["笔记","知识库","Markdown"]}\n只输出一个JSON数组，覆盖每个slug，不要markdown代码块。' },
        { role: 'user', content: JSON.stringify(payload) }
      ]
    });
    const req = https.request('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST', headers: { 'Authorization': 'Bearer ' + k, 'Content-Type': 'application/json' }
    }, res => {
      let buf = '';
      res.on('data', d => buf += d);
      res.on('end', () => {
        try {
          const j = JSON.parse(buf);
          const txt = j.choices[0].message.content;
          const m = txt.match(/\[[\s\S]*\]/);
          resolve(JSON.parse(m[0]));
        } catch (e) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(90000, () => { req.destroy(); resolve(null); });
    req.write(body); req.end();
  });
}

function main() {
  const works = JSON.parse(fs.readFileSync(WORKS, 'utf8'));
  const approved = works.filter(w => w && w.status === 'approved');
  const buckets = THEMES.map(() => []);
  approved.forEach(w => {
    const s = score(w);
    Object.keys(s).map(Number).sort((a, b) => s[b] - s[a]).slice(0, 2).forEach(ti => buckets[ti].push(w));
  });
  const topics = THEMES.map((t, ti) => {
    const ws = buckets[ti].slice().sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 12);
    return { slug: t.slug, title: t.title, works: ws.map(w => ({ id: w.id, title: w.title })) };
  }).filter(t => t.works.length >= 4);
  aiTexts(topics).then(texts => {
    const map = {};
    (texts || []).forEach(x => { if (x && x.slug) map[x.slug] = x; });
    const out = {
      updatedAt: new Date().toISOString(),
      generator: 'glm-4-flash',
      note: '只纳入 status=approved 的已上线作品；待发布作品发布后重跑本脚本纳入。',
      topics: topics.map((t, i) => {
        const ai = map[t.slug] || {}, d = DEF[t.slug] || {};
        return {
          slug: t.slug, no: i + 1, title: t.title,
          subtitle: ai.subtitle || d.subtitle || '',
          summary: ai.summary || d.summary || '',
          tags: (Array.isArray(ai.tags) && ai.tags.length) ? ai.tags : (d.tags || []),
          workIds: t.works.map(w => w.id),
          workNames: t.works.map(w => w.title)
        };
      })
    };
    fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');
    console.log('已生成', OUT, out.topics.length, '个专题，覆盖作品', out.topics.reduce((n, t) => n + t.workIds.length, 0));
    out.topics.forEach(t => console.log('  ', String(t.no).padStart(2), t.title, t.workIds.length, '件'));
  });
}
main();
