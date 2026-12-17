// ---------- 品牌橱窗页（/brand/:slug）：企业合作内容的落地页（服务端整页渲染） ----------
// 2026-11-12 定的「中改」口径：
//   · 站内露出仍然走既有广告位、仍然标「广告」——这一层不改，改了就是欺骗读者；
//   · 但企业不必交横幅素材：广告位的跳转地址直接填 /brand/<slug>，点进来先读产品故事，
//     读完再决定要不要去站外。本质还是投放，只是「素材」从一条横幅变成一页内容。
// 2026-11-12 晚补的一条支线：/enterprise 的免费入驻也落在这一页，所以这一页分两种身份，
// 由 brand.paid 决定（默认 false = 免费入驻）：
//   · paid=true  收费投放：首屏标「广告」、整页 noindex；
//   · paid=false 免费入驻：首屏标「企业合作（未收费）」、允许索引。
//   收钱就标广告、没收钱不冒充广告，两种都不许伪装成站内精选。
// 三条硬线（任何身份都不能破）：
//   1. 首屏第一行自曝身份 + 页脚免责说明，绝不伪装成站内精选/推荐；
//   2. 外链一律 rel="nofollow sponsored noopener"，target 新窗口——不留「买一条站内链」的口子；
//   3. 付费页不进索引（也避免被当成买链接），站内 sitemap 同样不收；免费入驻页不设此限。
// 数据存 data/brands.json（deploy 排除 data/，线上那份由后台「品牌橱窗」tab 维护，改完即生效不重启）。
// 与 /ads、/enterprise 的关系：/ads 卖位置（收费），/enterprise 请企业（免费），这里是交付物（企业那一页）。
'use strict';

module.exports = { register };

function register(deps) {
  const {
    app, seo, shell, sendHtml,
    requireAdmin, upload, compressUploads,
    readJSON, writeJSON,
    // 2026-12-10 企业自助入驻：游客自己填表直接发布，复用作品插图那套上传闸（magic + 内容安全）
    rateLimit, clientIp, uploadIntroImg, INTRO_IMG_MAGIC,
    wechatImgCheckBuffer, compressOneUpload, removeUpload, fs,
    // 2026-12-10 互动（评论/点赞/收藏）：品牌页不是作品，互动数据单独存，
    // 绝不写进 works.json / comments.json / user.favs——那会污染作品热度与后台账。
    // 内容安全沿用作品评论那套（敏感词 + 微信安全 + AI 初审），身份/头像口径也一致。
    currentUser, isAdmin, userByName, displayNameOf, avatarUrlOf,
    hitSensitive, wechatMsgCheck, aiReviewGate, ipKeyOf, saveUsers,
  } = deps;

  const FILE = 'brands.json';
  let brands = readJSON(FILE, []);
  if (!Array.isArray(brands)) brands = [];
  const saveBrands = () => writeJSON(FILE, brands);

  // ---------- 品牌页互动数据（2026-12-10）：与作品体系彻底分家 ----------
  // 一份独立文件，按 slug 分桶：{ [slug]: { likes: {vid:1}, comments: [...] } }
  // 点赞/评论匿名可参与（按 ipKeyOf 去重），收藏要登录（记 userId）。
  // 不进 works.json（不占作品热度）、不进 comments.json（不进作品评论后台）、不进 user.favs（不污染「我的收藏」）。
  const SOCIAL_FILE = 'brand-social.json';
  let social = readJSON(SOCIAL_FILE, {});
  if (!social || typeof social !== 'object' || Array.isArray(social)) social = {};
  const saveSocial = () => writeJSON(SOCIAL_FILE, social);
  const bucketOf = slug => social[slug] || (social[slug] = { likes: {}, comments: [] });
  const vidOf = req => {
    const u = currentUser(req);
    return u ? 'u:' + u.id : 'ip:' + ipKeyOf(req);
  };
  // 评论对外形状：头像只给实名账号，昵称按站内口径美化；owned 决定能不能删
  function shapeBrandComment(c, user, admin) {
    const anon = !!c.anon;
    const showName = anon ? String(c.username || '匿名') : displayNameOf(c.username);
    const account = anon ? null : userByName(c.username);
    return {
      id: c.id,
      displayName: showName,
      avatar: account ? avatarUrlOf(account) : '',
      authorRef: account ? (account.id || account.username) : '',
      text: c.text,
      createdAt: c.createdAt,
      owned: !!user && (user.username === c.username || admin),
      anon,
    };
  }

  // slug 只收小写字母/数字/连字符：它既是网址也是广告位里填的跳转地址，中文和空格只会让链接长得没法贴
  const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
  const clip = (s, n) => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
  const lines = (s, max) => String(s || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, max);
  // 图片只认两种来源：本站上传目录、外部 http(s)。不收 data:（太大）/ javascript:（危险）
  const imgOk = u => /^\/uploads\/[\w.\-]+$/.test(u) || /^https?:\/\//i.test(u);
  const imgUrl = (u, w) => (String(u || '').indexOf('/uploads/') === 0
    ? '/t/' + w + '/' + String(u).slice('/uploads/'.length) : String(u || ''));

  // 后台表单（都是字符串）→ 落盘结构。分段的规矩写在后台的输入框提示里，
  // 这里做最后一道清洗：长度上限、图片协议、链接协议，任何一条不合法就退成空值，不报错也不存脏数据。
  function fromForm(b) {
    const raw = b || {};
    const story = String(raw.story || '').split(/\n{2,}/)
      .map(s => s.trim()).filter(Boolean).slice(0, 12)
      .map(s => s.slice(0, 1200));
    const splitPair = l => {
      const i = l.indexOf('|');
      return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    };
    const points = lines(raw.points, 4).map(l => {
      const [t, d] = splitPair(l);
      return { t: t.trim().slice(0, 24), d: d.trim().slice(0, 120) };
    }).filter(p => p.t);
    const shots = lines(raw.shots, 6).map(l => {
      const [src, cap] = splitPair(l);
      return { src: src.trim(), cap: cap.trim().slice(0, 60) };
    }).filter(s => imgOk(s.src));
    return {
      slug: String(raw.slug || '').trim().toLowerCase(),
      name: clip(raw.name, 40),
      tagline: clip(raw.tagline, 80),
      lead: clip(raw.lead, 240),
      story, points, shots,
      audience: lines(raw.audience, 8).map(s => s.slice(0, 40)),
      logo: imgOk(String(raw.logo || '').trim()) ? String(raw.logo).trim() : '',
      cover: imgOk(String(raw.cover || '').trim()) ? String(raw.cover).trim() : '',
      ctaLabel: clip(raw.ctaLabel, 24),
      ctaUrl: /^https?:\/\//i.test(String(raw.ctaUrl || '').trim()) ? String(raw.ctaUrl).trim() : '',
      note: clip(raw.note, 80),
      // 收没收钱决定这一页怎么标（2026-11-12 加）：
      //   收费 = 「广告」+ noindex（法律要求标识，也不给"买链接"留口子）；
      //   免费入驻 = 「企业合作」+ 可索引（没收钱就不是广告，别乱标；企业也能靠这页被搜到）
      paid: !(raw.paid === false || raw.paid === '0' || raw.paid === 0 || raw.paid == null),
      active: !(raw.active === false || raw.active === '0' || raw.active === 0),
    };
  }

  const bySlug = slug => brands.find(b => b && b.slug === slug);
  const publicList = () => brands.filter(b => b && b.active !== false && b.name);

  // ---------- 企业自助入驻（2026-12-10 站长定）：游客自己填表 → 直接发布 ----------
  // 写进哪、不写哪，是这次改动的硬边界：
  //   · 只写 brands.json（/brand/<slug>），和后台手工建页同一份数据、同一套渲染；
  //   · 绝不写 tools.json、绝不给 partner、绝不进 affiliate/返佣台账——返佣产品注册/CPS 分成口径不同，
  //     混在一起站长没法分开投（站长 12-10 明确要求）；
  //   · source='ent-self' 让前台能打出「企业入驻」蓝标，和后台「企业合作 / 广告」一眼分开；
  //   · paid 恒 false（不收费就不许标广告）、active 恒 true（直接发布，无待审队列）。
  const SELF_SOURCE = 'ent-self';
  const normUrl = u => String(u || '').trim().toLowerCase().replace(/\/+$/, '');

  // 图片上传：给自助表单用，和作品插图同一套闸（游客可用，按 IP 限频）
  app.post('/api/enterprise/upload', (req, res) => {
    if (!rateLimit('entimg:' + clientIp(req), 12, 3600e3)) {
      return res.status(429).json({ error: '图片传得太频繁，等一会儿再试' });
    }
    uploadIntroImg(req, res, async err => {
      if (err) return res.status(400).json({ error: '上传失败：' + err.message });
      const f = req.file;
      if (!f) return res.status(400).json({ error: '请选择一张图片' });
      const url = '/uploads/' + f.filename;
      const reject = msg => { removeUpload(url); res.status(400).json({ error: msg }); };
      let buf;
      try { buf = await fs.promises.readFile(f.path); } catch { return reject('图片读取失败，请重试'); }
      const magic = (buf && buf.length > 12) ? INTRO_IMG_MAGIC.find(m => m.test(buf)) : null;
      if (!magic) return reject('只支持 jpg / png / gif / webp 图片');
      await compressOneUpload(f);
      const chk = await wechatImgCheckBuffer(buf, magic.mime);
      if (chk.pass === false) return reject('图片未通过平台内容安全检测，请更换图片');
      res.json({ url });
    });
  });

  // 填表即发布：字段清洗直接复用后台那套 fromForm，避免两套口径越改越偏
  app.post('/api/enterprise/apply', (req, res) => {
    // 蜜罐：机器人在隐藏字段填了东西就假装成功，不写库
    const body = req.body || {};
    if (String(body.hp || '').trim()) return res.json({ ok: true, slug: '', url: '/' });
    if (!rateLimit('entapply:' + clientIp(req), 6, 3600e3)) {
      return res.status(429).json({ error: '提交太频繁，一小时后再试' });
    }
    const p = fromForm(body);
    if (!SLUG_RE.test(p.slug)) return res.status(400).json({ error: '网址缩写只能用 2-41 位小写字母、数字或连字符' });
    if (!p.name) return res.status(400).json({ error: '产品名必填' });
    if (!p.story.length && !p.points.length) return res.status(400).json({ error: '至少写一段产品故事或一条卖点' });
    if (!p.ctaUrl) return res.status(400).json({ error: '产品主页或下载地址必填（https:// 开头）' });
    const contact = clip(body.contact, 120);
    if (!contact) return res.status(400).json({ error: '留个能联系上的邮箱或微信' });

    // 去重：slug 撞了、或产品主页已经收过（同一产品主体＝同一件，只认首次提交）
    const dupSlug = brands.find(b => b.slug === p.slug);
    if (dupSlug) return res.status(400).json({ error: '这个网址缩写已被占用，换一个' });
    const dupUrl = p.ctaUrl && brands.find(b => normUrl(b.ctaUrl) && normUrl(b.ctaUrl) === normUrl(p.ctaUrl));
    if (dupUrl) return res.status(400).json({ error: '这个产品已经收过一页了（/brand/' + dupUrl.slug + '），别重复提交' });

    const now = new Date().toISOString();
    const b = Object.assign({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      createdAt: now, submittedAt: now, source: SELF_SOURCE, contact,
    }, p, { paid: false, active: true, updatedAt: now });
    brands.push(b);
    saveBrands();
    res.json({ ok: true, slug: p.slug, url: '/brand/' + p.slug });
  });

  // ---------- 品牌页互动接口 ----------

  // 互动概览：读者进页面先拉这个，拿到赞数/收藏数/评论数与「我是否已赞已藏」
  app.get('/api/brands/:slug/social', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const b = bySlug(slug);
    if (!b || b.active === false) return res.status(404).json({ error: '这一页不存在' });
    const bucket = bucketOf(slug);
    const user = currentUser(req);
    const likes = Object.keys(bucket.likes || {}).filter(k => bucket.likes[k] === 1).length;
    const comments = Array.isArray(bucket.comments) ? bucket.comments : [];
    res.json({
      likes,
      liked: vidOf(req) in (bucket.likes || {}) && bucket.likes[vidOf(req)] === 1,
      comments: comments.length,
      faved: !!(user && (user.brandFavs || []).indexOf(slug) !== -1),
    });
  });

  // 点赞 / 取消点赞（匿名可）：vid 去重，来回切净额守恒，和作品点赞同一套口径
  app.post('/api/brands/:slug/like', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const b = bySlug(slug);
    if (!b || b.active === false) return res.status(404).json({ error: '这一页不存在' });
    if (!rateLimit('brlike:' + clientIp(req), 60, 60000)) return res.status(429).json({ error: '操作太频繁了' });
    const bucket = bucketOf(slug);
    if (!bucket.likes) bucket.likes = {};
    const vid = vidOf(req);
    const on = !(req.body && req.body.on === false);
    const was = bucket.likes[vid] === 1;
    if (on === was) {
      const likes = Object.keys(bucket.likes).filter(k => bucket.likes[k] === 1).length;
      return res.json({ likes, liked: was });
    }
    bucket.likes[vid] = on ? 1 : 0;
    saveSocial();
    const likes = Object.keys(bucket.likes).filter(k => bucket.likes[k] === 1).length;
    res.json({ likes, liked: on });
  });

  // 收藏 / 取消收藏（需登录）：记在 user.brandFavs，和家庭收藏夹分家
  app.post('/api/brands/:slug/fav', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const b = bySlug(slug);
    if (!b || b.active === false) return res.status(404).json({ error: '这一页不存在' });
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: '登录后才能收藏' });
    if (!rateLimit('brfav:' + user.id, 120, 60000)) return res.status(429).json({ error: '操作太频繁了' });
    if (!Array.isArray(user.brandFavs)) user.brandFavs = [];
    const on = !!(req.body && req.body.on);
    const i = user.brandFavs.indexOf(slug);
    if (on && i === -1) user.brandFavs.unshift(slug);
    else if (!on && i !== -1) user.brandFavs.splice(i, 1);
    saveUsers();   // 走 server.js 的同一条落盘，别自己写 users.json 造成内存/磁盘分叉
    res.json({ faved: user.brandFavs.indexOf(slug) !== -1 });
  });

  // 评论列表（公开）：实名/匿名混排，匿名昵称原样、实名走美化，按时间正序
  app.get('/api/brands/:slug/comments', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const b = bySlug(slug);
    if (!b || b.active === false) return res.status(404).json({ error: '这一页不存在' });
    const bucket = bucketOf(slug);
    const user = currentUser(req);
    const admin = isAdmin(req);
    const list = (Array.isArray(bucket.comments) ? bucket.comments : [])
      .slice().sort((a, c) => (a.createdAt || 0) - (c.createdAt || 0))
      .map(c => shapeBrandComment(c, user, admin));
    res.json(list);
  });

  // 发表评论（登录 / 匿名）：和作品评论同一套闸——限流、敏感词、微信安全、AI 初审
  app.post('/api/brands/:slug/comments', async (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const b = bySlug(slug);
    if (!b || b.active === false) return res.status(404).json({ error: '这一页不存在' });
    const user = currentUser(req);
    const anon = !user;
    if (!rateLimit('brcomment:' + clientIp(req), anon ? 5 : 20, 600000)) {
      return res.status(429).json({ error: anon ? '发言太频繁了，登录后可继续' : '评论太频繁，请稍后再试' });
    }
    const body = req.body || {};
    const text = String(body.text || '').trim();
    if (!text) return res.status(400).json({ error: '内容不能为空' });
    if (text.length > 500) return res.status(400).json({ error: '最多 500 字' });
    if (anon && text.length < 2) return res.status(400).json({ error: '至少写 2 个字吧' });
    let username = user ? user.username : String(body.nickname || '').replace(/[<>\r\n]/g, '').trim().slice(0, 20);
    if (!username) username = '匿名';
    if (hitSensitive(text + username)) return res.status(400).json({ error: '内容包含违规词，请修改后重试' });
    try {
      const wx = await wechatMsgCheck(text, user && user.wechat && user.wechat.openid);
      if (wx.pass === false) return res.status(400).json({ error: '评论未通过内容安全检测，请修改后重试' });
      const ai = await aiReviewGate('品牌页评论：' + text);
      if (ai.pass === false) return res.status(400).json({ error: '评论疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，请修改后重试' });
    } catch (e) {
      // 审核服务抖动不挡住读者：敏感词 + 限流 + 管理员删已经兜底
    }
    const bucket = bucketOf(slug);
    if (!Array.isArray(bucket.comments)) bucket.comments = [];
    const c = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      username, anon, text, createdAt: Date.now(),
    };
    bucket.comments.push(c);
    saveSocial();
    res.json({ ok: true, comment: shapeBrandComment(c, user, isAdmin(req)), total: bucket.comments.length });
  });

  // 删除自己的评论（管理员可删全部）
  app.delete('/api/brands/:slug/comments/:id', (req, res) => {
    const slug = String(req.params.slug || '').toLowerCase();
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: '请先登录' });
    const bucket = bucketOf(slug);
    const list = Array.isArray(bucket.comments) ? bucket.comments : [];
    const i = list.findIndex(c => c.id === req.params.id);
    if (i < 0) return res.status(404).json({ error: '评论不存在' });
    if (list[i].username !== user.username && !isAdmin(req)) return res.status(403).json({ error: '只能删自己的评论' });
    list.splice(i, 1);
    saveSocial();
    res.json({ ok: true, total: list.length });
  });

  // 前台：品牌橱窗页 ----------
  function renderBrand(b, base) {
    // 三种身份，三种标（2026-12-10 补齐自助入驻这一档）：
    //   收费投放＝「广告」；后台建页＝「企业合作」；游客自助提交＝「企业入驻」。
    // 自助那一档用独立蓝标 + 「未收费」副标，跟收费的橙色「广告」标一眼分开。
    // 2026-12-10 站长定：对外文案一律不提返佣 / 分成 / 台账口径，只说「不收费、标企业入驻」。
    // 下面这些区分仍按内部约束执行（不写 tools.json、不进返佣台账），只是不再写给访客看。
    const paid = b.paid === true;
    const self = b.source === SELF_SOURCE;
    const flagText = paid ? '广告' : (self ? '企业入驻' : '企业合作');
    const flagSub = paid ? '品牌橱窗 · 企业合作内容（付费展示）'
      : (self ? '品牌自助提交 · 未收费' : '品牌橱窗 · 企业合作内容（未收费）');
    const desc = seo.truncate(b.lead || b.tagline || `${b.name} 的产品故事`, 150);
    const headHtml = seo.head({
      title: `${b.name}${b.tagline ? ' · ' + b.tagline : ''} - 品牌橱窗 - ${seo.SITE_NAME}`,
      description: desc,
      // 付费页不进索引：它是一页商业内容，不该靠搜索白拿自然流量（也是不给「买链接」留口子）；
      // 免费入驻页不设这个限制——没收钱就不是广告，企业也该能被搜到
      noindex: paid ? 'follow' : '',
      canonical: base + '/brand/' + b.slug,
      image: b.cover ? seo.absolute(base, imgUrl(b.cover, 1200)) : '',
      imageAlt: b.name,
      type: 'website',
      jsonLd: [
        seo.breadcrumbLd(base, [
          { name: '首页', href: '/' }, { name: '品牌橱窗' }, { name: b.name },
        ]),
        // 明确告诉搜索/聚合方：这是一页企业合作内容，不是站方编辑推荐
        {
          '@context': 'https://schema.org', '@type': 'WebPage',
          name: `${b.name} · 品牌橱窗`, url: base + '/brand/' + b.slug,
          description: desc, isAccessibleForFree: true,
          about: { '@type': 'Brand', name: b.name },
          disclaimer: paid
            ? '企业合作内容（广告），由品牌方提供内容并支付展示费用。'
            : (self ? '企业自助入驻内容，由品牌方自行提交，站方未收取展示费用。'
                    : '企业合作内容，由品牌方提供内容，站方未收取展示费用。'),
        },
      ],
    });

    const cta = b.ctaUrl ? `<a class="btn-primary brand-btn" href="${seo.esc(b.ctaUrl)}"
        target="_blank" rel="nofollow sponsored noopener">${seo.esc(b.ctaLabel || '去产品主页看看')} ↗</a>` : '';
    const ctaFoot = b.ctaUrl ? `<a class="btn-primary brand-btn" href="${seo.esc(b.ctaUrl)}"
        target="_blank" rel="nofollow sponsored noopener">${seo.esc(b.ctaLabel || '去产品主页看看')} ↗</a>` : '';

    // logo 走 400 档：/t/ 只认 32/400/800/1200/1600（见 server.js THUMB_SIZES），写 200 会 404 破图
    const logoHtml = b.logo
      ? `<img class="brand-logo-img" src="${seo.esc(imgUrl(b.logo, 400))}" alt="${seo.esc(b.name)}" />`
      : `<span class="brand-logo-txt" aria-hidden="true">${seo.esc(String(b.name || '?').slice(0, 1))}</span>`;

    const coverStyle = b.cover ? ` style="--brand-cover:url('${seo.esc(imgUrl(b.cover, 1600))}')"` : '';

    const storyHtml = b.story && b.story.length
      ? `<section class="brand-story">
          <div class="brand-sec-head"><span class="brand-sec-kicker">ABOUT</span><h2>产品故事</h2></div>
          <div class="brand-prose">${b.story.map(p => `<p>${seo.esc(p)}</p>`).join('')}</div>
        </section>` : '';

    const pointsHtml = b.points && b.points.length
      ? `<section class="brand-points-wrap">
          <div class="brand-sec-head"><span class="brand-sec-kicker">HIGHLIGHTS</span><h2>为什么值得试试</h2></div>
          <div class="brand-points">
          ${b.points.map((p, i) => `<div class="brand-point">
            <span class="brand-point-no">0${i + 1}</span>
            <h3>${seo.esc(p.t)}</h3>${p.d ? `<p>${seo.esc(p.d)}</p>` : ''}
          </div>`).join('')}
          </div>
        </section>` : '';

    const shotsHtml = b.shots && b.shots.length
      ? `<section class="brand-shots">
          ${b.shots.map(s => `<figure class="brand-shot">
            <img src="${seo.esc(imgUrl(s.src, 1200))}" alt="${seo.esc(s.cap || b.name)}" loading="lazy" />
            ${s.cap ? `<figcaption>${seo.esc(s.cap)}</figcaption>` : ''}
          </figure>`).join('')}
        </section>` : '';

    const whoHtml = b.audience && b.audience.length
      ? `<section class="brand-who">
          <div class="brand-sec-head"><span class="brand-sec-kicker">FOR YOU</span><h2>适合谁用</h2></div>
          <ul>${b.audience.map(a => `<li>${seo.esc(a)}</li>`).join('')}</ul>
        </section>` : '';

    // 互动区（2026-12-10）：点赞 / 收藏 / 评论。数据独立，前端在 setupBrandSocial 里拉 /api/brands/:slug/social
    const socialHtml = `<section class="brand-social" data-brand-slug="${seo.esc(b.slug)}">
      <div class="brand-social-bar">
        <button type="button" class="bs-act" data-bs="like" aria-pressed="false" title="觉得不错点个赞">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.7-8.5C.9 9.6 2.4 6 6 6c2 0 3.3 1.1 4 2.2C10.7 7.1 12 6 14 6c3.6 0 5.1 3.6 3.7 6.5C19.5 16.4 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
          <span class="bs-act-label">赞</span><span class="bs-act-num" data-bs-num="like">0</span>
        </button>
        <button type="button" class="bs-act" data-bs="fav" aria-pressed="false" title="收藏这一页">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4-7 4V4.5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
          <span class="bs-act-label">收藏</span>
        </button>
        <a class="bs-act bs-jump" href="#brandComments" title="跳到评论区">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M20 15a3 3 0 0 1-3 3H8l-5 3V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
          <span class="bs-act-label">讨论</span><span class="bs-act-num" data-bs-num="cmt">0</span>
        </a>
      </div>
      <div class="brand-cmt" id="brandComments">
        <div class="brand-cmt-head"><h3>聊聊这个产品</h3><span class="brand-cmt-tip">说好说坏都行，真实体验最有用</span></div>
        <form class="brand-cmt-form" data-bs-form>
          <textarea name="text" rows="3" maxlength="500" placeholder="你用过吗？体验怎么样，或者想问点什么…" required></textarea>
          <div class="brand-cmt-form-row">
            <input type="text" name="nickname" maxlength="20" placeholder="昵称（不登录也能留）" />
            <button type="submit" class="btn-primary brand-btn">发表</button>
          </div>
          <p class="brand-cmt-hint" data-bs-hint>登录后可用站内昵称发言；匿名发言留个昵称就好。</p>
        </form>
        <div class="brand-cmt-list" data-bs-list><p class="brand-cmt-empty">还没有人发言，来当第一个。</p></div>
      </div>
    </section>`;

    const block = `<div id="seoContent" class="seo-wrap brand-page">
    ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '品牌橱窗' }, { name: b.name }])}

    <header class="brand-hero${b.cover ? ' has-cover' : ''}"${coverStyle}>
      <!-- 「广告 / 企业合作」必须在首屏、在标题之前读得到：读者有权第一眼就知道这是什么内容 -->
      <div class="brand-flag-row">
        <span class="brand-flag${paid ? '' : (self ? ' is-self' : ' is-coop')}">${flagText}</span>
        <span class="brand-flag-txt">${flagSub}${b.note ? ' · ' + seo.esc(b.note) : ''}</span>
      </div>
      <div class="brand-hero-main">
        <div class="brand-logo">${logoHtml}</div>
        <div class="brand-hero-id">
          <h1>${seo.esc(b.name)}</h1>
          ${b.tagline ? `<p class="brand-tagline">${seo.esc(b.tagline)}</p>` : ''}
        </div>
      </div>
      ${b.lead ? `<p class="brand-lead">${seo.esc(b.lead)}</p>` : ''}
      <div class="brand-cta-row">
        ${cta}
        <a class="btn-ghost brand-btn-ghost" href="/">继续逛橱窗 →</a>
      </div>
    </header>

    ${socialHtml}
    ${storyHtml}
    ${pointsHtml}
    ${shotsHtml}
    ${whoHtml}

    <section class="brand-final">
      <h2>${b.ctaUrl ? '想自己试试？' : '想找他们聊聊？'}</h2>
      <p>产品信息与图片由品牌方提供；本站只按档期展示，不代为背书。用着不对，随时去站内提反馈。</p>
      <div class="brand-cta-row">
        ${ctaFoot || '<a class="btn-primary brand-btn" href="/">回橱窗逛逛</a>'}
      </div>
    </section>

    <p class="brand-disclaimer">
      ${paid
        ? `本页为<b>企业合作内容（广告）</b>：${seo.esc(b.name)} 购买了造梦橱窗的展示位，页面内容由品牌方提供，
      站方按《互联网广告管理办法》标识。它不代表站内编辑推荐，也不影响站里的作品排序。
      <a href="/ads">了解投放方式</a>`
        : (self
          ? `本页为<b>企业自助入驻内容</b>：${seo.esc(b.name)} 通过站内入驻表单自行提交，站方<b>未收取展示费用</b>，
          内容由品牌方提供、按当期展示，不代为背书，也不代表站内编辑推荐。<a href="/enterprise">了解入驻方式</a>`
          : `本页为<b>企业合作内容</b>：${seo.esc(b.name)} 通过站内入驻通道提交，站方<b>未收取展示费用</b>，
      内容由品牌方提供、按当期展示，不代为背书。它不代表站内编辑推荐，也不影响站里的作品排序。
      <a href="/enterprise">了解入驻方式</a>`)}
    </p>
  </div>`;
    return shell(headHtml, block);
  }

  app.get('/brand/:slug', (req, res) => {
    const b = bySlug(String(req.params.slug || '').toLowerCase());
    // 下线/不存在都回 404 页（不 302 回首页：免得以为链接有效，也让搜索引擎干净地丢掉）
    if (!b || b.active === false) return notFoundPage(req, res);
    sendHtml(res, renderBrand(b, seo.baseUrl(req)));
  });

  function notFoundPage(req, res) {
    const base = seo.baseUrl(req);
    const headHtml = seo.head({
      title: `品牌橱窗不存在 - ${seo.SITE_NAME}`,
      description: '这一页品牌橱窗不存在或已下线。',
      noindex: 'nofollow',
      canonical: base + '/brand/',
    });
    const block = `<div id="seoContent" class="seo-wrap brand-page">
      ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '品牌橱窗' }])}
      <section class="brand-missing">
        <h1>这一页已经下线了</h1>
        <p>品牌橱窗按投放档期展示，档期结束后页面就会撤掉。想看看橱窗里还有什么，回首页逛一圈。</p>
        <p><a class="btn-primary brand-btn" href="/">回首页</a></p>
      </section>
    </div>`;
    sendHtml(res, shell(headHtml, block), 404);
  }

  // ---------- 后台：品牌橱窗的增删改查 ----------
  const brief = () => brands.map(b => ({
    id: b.id, slug: b.slug, name: b.name, tagline: b.tagline,
    active: b.active !== false, paid: b.paid === true, updatedAt: b.updatedAt || '',
    hasCover: !!b.cover, story: (b.story || []).length,
    source: b.source || '', contact: b.contact || '',   // 自助入驻的来源与联系方式，只给后台看（前台不渲染）
  }));

  app.get('/api/admin/brands', requireAdmin, (req, res) => res.json({ brands: brief() }));

  app.get('/api/admin/brands/:id', requireAdmin, (req, res) => {
    const b = brands.find(x => x.id === req.params.id);
    if (!b) return res.status(404).json({ error: '找不到这一页' });
    res.json(b);
  });

  // 图片上传：只存盘返回地址，字段由前端自己拼进表单（logo / cover / 截图共用这一个入口）
  app.post('/api/admin/brands/upload', requireAdmin, (req, res) => {
    upload(req, res, async err => {
      if (err) return res.status(400).json({ error: '上传失败：' + err.message });
      await compressUploads(req);
      const f = (req.files && (req.files.image || req.files.images) || [])[0];
      if (!f) return res.status(400).json({ error: '没有收到图片' });
      res.json({ url: '/uploads/' + f.filename });
    });
  });

  app.post('/api/admin/brands', requireAdmin, (req, res) => {
    const p = fromForm(req.body);
    if (!SLUG_RE.test(p.slug)) return res.status(400).json({ error: 'slug 只能用 2-41 位小写字母、数字或连字符（它会变成 /brand/xxx 这个网址）' });
    if (!p.name) return res.status(400).json({ error: '品牌 / 产品名必填' });
    if (!p.story.length && !p.points.length) return res.status(400).json({ error: '至少要有一段产品故事或一条卖点，否则这页没内容可读' });
    const id = String((req.body || {}).id || '');
    const dup = brands.find(x => x.slug === p.slug && x.id !== id);
    if (dup) return res.status(400).json({ error: 'slug 已被「' + dup.name + '」占用，换一个' });
    let b = id ? brands.find(x => x.id === id) : null;
    if (id && !b) return res.status(404).json({ error: '找不到这一页' });
    if (!b) {
      b = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: new Date().toISOString() };
      brands.push(b);
    }
    Object.assign(b, p, { updatedAt: new Date().toISOString() });
    saveBrands();
    res.json({ ok: true, brands: brief() });
  });

  app.delete('/api/admin/brands/:id', requireAdmin, (req, res) => {
    const i = brands.findIndex(x => x.id === req.params.id);
    if (i < 0) return res.status(404).json({ error: '找不到这一页' });
    brands.splice(i, 1);
    saveBrands();
    res.json({ ok: true, brands: brief() });
  });

  // 给 /ads 之类的外面用：站点有几页品牌橱窗在展示（数字不对外保证，只是让人知道这个形态真的在用）
  return { count: () => publicList().length };
}
