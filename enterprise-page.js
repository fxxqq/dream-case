// ---------- 企业产品入驻（/enterprise）：不谈钱、只看产品的入驻邀请页（服务端整页渲染） ----------
// 2026-11-12 站长口径：企业不一定非得是来买广告的，有真产品也该有一扇门，而且这扇门不该是价目表。
// 所以这一页和 /ads 是两条独立的路：
//   · /ads        = 收钱的广告位（标「广告」、按周起投、有刊例）
//   · /enterprise = 不收钱的入驻（标「企业合作」、看产品、不承诺位置和曝光）
// 三条自我约束（改这一页别破）：
//   1. 不写价格、不写"套餐"、不写"加急"——一写就变回刊例页，这页的存在意义就没了；
//   2. 不承诺位置和曝光：只说「合适就安排」，不是流量采买；
//   3. 说清代价：外链 nofollow、不冒充站内精选、页面上标「企业合作」。
// 2026-12-21：本页只做说明，填写入口统一 /publish?kind=enterprise；数据结构与发布接口沿用企业自助入驻原链路。
'use strict';

module.exports = { register };

function register(deps) {
  const { app, seo, shell, sendHtml, visibleWorks, authorEntries } = deps;

  // 2026-12-10 站长定：企业入驻改成自助填表、填完直接发布，不再让站长每次手录。
  // 2026-12-21：企业入驻并入普通作品发布（/publish?kind=enterprise → /api/works，作品库 works.json），
  // 旧 /brand/xxx 品牌橱窗页已删除；本页只做说明，不再单独存 brands.json。
  // 2026-12-10 站长定：这些内部分账口径只留注释给维护者看，页面文案一律不写给访客（FAQ / meta / 页尾都清）。

  app.get('/enterprise', (req, res) => {
    const base = seo.baseUrl(req);
    const worksCount = typeof visibleWorks === 'function' ? visibleWorks().length : 0;
    const authorCount = typeof authorEntries === 'function' ? authorEntries().length : 0;
    // 2026-11-12 晚站长改口径：数量直接展示实数，不再做「x00+」模糊取整（原口径作废）

    const headHtml = seo.head({
      title: `企业产品入驻 - 只看产品 - ${seo.SITE_NAME}`,
      description: seo.truncate(
        '造梦橱窗的企业入驻通道：不收费，填一页资料当场发布普通作品，不用等审核。'
        + '使用统一作品卡、详情页、榜单与随机推荐，页面标「企业认证」，和广告投放分开。'
        + '站里现在有 ' + worksCount + ' 件个人创作者的作品。', 150),
      keywords: '企业产品入驻,独立开发者社区,产品合作,造梦橱窗',
      canonical: base + '/enterprise',
      type: 'website',
      jsonLd: [
        seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '企业产品入驻' }]),
        {
          '@context': 'https://schema.org', '@type': 'WebPage',
          name: '企业产品入驻', url: base + '/enterprise',
          description: '不收费、只看产品的企业入驻通道：交产品，我们真用一遍，合适就发布成一件普通作品。',
        },
      ],
    });

    // 2026-12-21：说明页保留，所有填写入口统一进 /publish，避免企业表单散落在弹窗和独立页两处。
    const ctaBtn = (label, extra) => `<a class="btn-primary ent-btn" href="/publish?kind=enterprise">${label}</a>${extra || ''}`;

    const block = `<div id="seoContent" class="seo-wrap ent-page">
    ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '企业产品入驻' }])}

    <section class="ent-hero">
      <span class="ent-eyebrow">企业产品入驻 · 长期开放</span>
      <h1>只要产品够硬，<br /><em>尽管提交</em></h1>
      <p class="ent-sub">这里是个人创作者的橱窗，也留了几格给认真做产品的团队。
      如果你做出了真有人用的东西，只是还没什么人知道——填一页，当场就发布成站内普通作品。
      入驻<b>不收费</b>，不用等审核，也不用先准备材料。</p>
      <div class="ent-cta-row">
        ${ctaBtn('填写资料，立即上线')}
        <a class="btn-ghost ent-btn-ghost" href="/">先看看站里都收了什么</a>
      </div>
      <p class="ent-chips"><span>不收费</span><span>填完即上线</span><span>不用等审核</span><span>内容你先填好</span></p>
    </section>

    <p class="ent-fact">站里现在有 <b>${worksCount}</b> 件作品、<b>${authorCount}</b> 位做过东西的人。
    他们来这儿是找工具、找灵感、找同行的——不是刷信息流的。</p>

    <section class="ent-sec">
      <div class="ent-sec-head">
        <h2>什么样的产品，我们会请进来</h2>
        <p>四条不用全占，但至少要占三条。判断标准很土：我们自己会不会用。</p>
      </div>
      <div class="ent-cards">
        <div class="ent-card"><h3>自己做的，不是贴牌</h3><p>团队自己写代码、自己做设计。换皮套壳、白牌代工、拿模板拼出来的站，不算。</p></div>
        <div class="ent-card"><h3>有人在维护</h3><p>有更新记录、有文档、有人回消息。上一个版本停在两年前的，先别来。</p></div>
        <div class="ent-card"><h3>对个人用户友好</h3><p>能免费用、有免费额度，或者价格写得清清楚楚。不搞「联系销售才知道多少钱」。</p></div>
        <div class="ent-card"><h3>愿意给社区一点实在的</h3><p>试用码、折扣、开放文档、开源组件，什么都好。不给也能谈，但给了更容易被记住。</p></div>
      </div>
    </section>

    <section class="ent-sec">
      <div class="ent-sec-head">
        <h2>这几种，先别来</h2>
        <p>省得双方白花时间。下面这些不是「审核不过」，是根本不在这一页的射程里。</p>
      </div>
      <ul class="ent-no">
        <li><b>纯导流的落地页、聚合站、返利站</b><span>产品不是自己的，来了也只是多一个入口。</span></li>
        <li><b>想买一条能传权重的外链</b><span>这里的外链一律 nofollow，不做 SEO 资源，多少钱都不做。</span></li>
        <li><b>灰产、贷款导流、夸大宣传</b><span>「稳赚不赔」「三天见效」这类，一句都不行。</span></li>
        <li><b>只想要一个 logo 挂在首页</b><span>内容全丢给站方写的，做不出能读的一页，也就不必占这个位置。</span></li>
      </ul>
    </section>

    <section class="ent-sec">
      <div class="ent-sec-head">
        <h2>进来之后，你拿到什么</h2>
        <p>和普通作品一样的展示与互动，只多一枚企业认证标识。</p>
      </div>
      <div class="ent-cards is-three">
        <div class="ent-card">
          <h3>一张普通作品卡</h3>
          <p>网址是 <b>/w/你的产品名</b>：封面、标题、一句话介绍、产品故事、卖点、截图、适合谁用。
          和其他作品同一套卡片与详情页排版，不收任何费用。</p>
        </div>
        <div class="ent-card">
          <h3>同池参与榜单与随机推荐</h3>
          <p>作品和普通投稿一起进入首页、榜单、搜索与「随便逛逛」的随机推荐池。
          <b>不承诺固定位置，也不承诺曝光量</b>——排在哪里由作品数据和当期推荐规则决定。</p>
        </div>
        <div class="ent-card">
          <h3>同样的点赞、收藏与评论</h3>
          <p>使用普通作品的详情页和互动接口，访客数、点赞、收藏、评论都按作品口径统计。
          企业认证只标明主体身份，不改变作品排序。</p>
        </div>
      </div>
      <p class="ent-note">企业产品会标注<b>「企业认证」</b>，明确主体身份；卡片、详情页和互动与普通作品完全一致，
      同池参与榜单与随机推荐，不另外加权。想让人信任，靠写清楚自己是谁，不靠把标识藏起来。</p>
    </section>

    <section class="ent-sec">
      <div class="ent-sec-head">
        <h2>怎么进来</h2>
        <p>一份表单，填完当场发布，不用等回音。</p>
      </div>
      <ol class="ent-steps">
        <li><b>1</b><div><h3>填一页资料</h3><p>产品名、一句话、产品故事、卖点、适合谁、产品主页链接，能传图就传图。
        留个邮箱或微信给站长（只他能看到，不上页面）。</p></div></li>
        <li><b>2</b><div><h3>当场发布普通作品</h3><p>提交成功立刻上线，网址是 <b>/w/你填的缩写</b>，链接当场给你。
        卡片和详情页与普通作品一致，只多一枚企业认证标识。</p></div></li>
        <li><b>3</b><div><h3>之后随时改</h3><p>想改文案、换截图，留言给站长就行，不另收费。
        内容不合规或夸大宣传的，我们会下线并说明原因。</p></div></li>
      </ol>
      <div class="ent-cta-row">
        ${ctaBtn('填写资料，立即上线')}
        <span class="ent-cta-hint">和广告投放是两回事，互不混淆。</span>
      </div>
    </section>

    <section class="ent-sec">
      <div class="ent-sec-head"><h2>你可能想问</h2></div>
      <div class="ent-faq">
        <details><summary>真的不收钱？</summary>
          <p>真的。这一页不会出现任何价格。之后如果你想买站内广告位，那是另一件事，
          写在 <a href="/ads">投放合作</a> 那页，和入驻互不绑定——不买广告也照样能入驻。</p></details>
        <details><summary>能给 dofollow 外链吗？</summary>
          <p>不能。所有站外链接都是 <code>rel="nofollow sponsored"</code>，不传权重。
          指望拿这一页做 SEO 的，别浪费时间，我们也不想把站做成一个卖链接的地方。</p></details>
        <details><summary>能保证多少曝光？</summary>
          <p>不能，也不承诺。企业作品和普通作品进同一个推荐池，位置由榜单数据、随机推荐和当期规则决定。
          谁跟你说能保底多少 PV，都是在卖数字，不是在帮你做产品。</p></details>
        <details><summary>填了就一定上线吗？</summary>
          <p>当场就上线，不用等回复。但如果宣传不实、导灰产、内容和产品对不上，我们会下线并联系你说明原因。</p></details>
        <details><summary>已经在投广告的，还能入驻吗？</summary>
          <p>能，但两者分得很清：广告位标「广告」、按周付费、有曝光数据；
          入驻页标「企业合作」、不收费、不进广告统计。两者不互相打折，也不互相绑定。</p></details>
      </div>
    </section>

    <section class="ent-final">
      <h2>把一个产品，讲成一件站内作品</h2>
      <p>不用做素材、不用写 Brief，把产品信息填进表单，当场就拥有普通作品卡和详情页。</p>
      <div class="ent-cta-row">
        ${ctaBtn('填写资料，立即上线')}
        <a class="btn-ghost ent-btn-ghost" href="/">先逛逛橱窗</a>
      </div>
    </section>

    <p class="ent-disclaimer">本站保留拒绝权：产品不合规、宣传不实，或和站内读者明显无关的，会上线后下线并说明原因。
    企业自助入驻内容由品牌方自行填写，作品卡与详情页标注「企业认证」，与普通作品同池展示，不代为背书；
    想直接买广告位（按周付费、标「广告」）的，看 <a href="/ads">投放合作</a>。</p>
  </div>`;

    // 整页 SSR：内容必须落在 <main> 直属的 SEO_BODY（第二个参数），
    // 落到第三个参数会塞进 #homeView 里，跟首页卡片叠在一起
    sendHtml(res, shell(headHtml, block));
  });
}
