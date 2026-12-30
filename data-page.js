/**
 * 公开「站点数据」页（/data）的渲染模块（2026-12-28）
 *
 * 起因：站长想让访客直观看到「每天有很多人来逛」——把最近 30 天的访问次数、访客人数、
 * 新增创作者公开出来，当作真实、可核对的活跃度证明。
 *
 * 设计取舍：
 * 1. 独立 SSR 页（挂 SPA 外壳，站头/页脚/AdSense 全站统一），真人与爬虫拿同一份 HTML；
 *    图表用服务端直出的内联 SVG，不依赖任何图表库或客户端 JS。
 * 2. 只展示聚合数字（天级），不暴露任何访客身份、来源明细或账号；
 *    口径与页脚 /api/site-stats 完全一致（扣排除名单与单日 50 次上限、双端合并去重、
 *    注册按非企业账号含微信辅助号），页面上把口径写清楚。
 * 3. 样式前缀 dp- 内联收口，不改全站 style.css。
 * 4. 2026-12-29 站长要求右侧加谷歌广告：≥1120px 分两栏（左栏内容 + 右栏 300px 广告，
 *    与首页/榜单/酒馆/推广联盟同宽同码），窄屏收起右栏、保留底部横幅。
 */
'use strict';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[m]);
}
function fmt(n) {
  return (Number(n) || 0).toLocaleString('en-US');
}
const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function wdOf(d) {
  const t = new Date(String(d) + 'T00:00:00');
  return Number.isFinite(t.getTime()) ? WD[t.getDay()] : '';
}
function mmdd(d) {
  return String(d || '').slice(5).replace('-', '/');
}

const STYLE = `
<style>
  .dp-wrap { max-width: 1220px; }
  .dp-wrap * { box-sizing: border-box; }
  /* 2026-12-29：右栏 300px 谷歌广告，与全站双栏（1fr / 300px + 24px）拉齐；
     1120px 以下收起右栏，单栏仍由页面底部 #adsDataBar 承载广告 */
  .dp-grid { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 24px; align-items: start; }
  .dp-main { min-width: 0; }
  .dp-rail { width: 300px; max-width: 100%; }
  .dp-rail .adsense-unit { text-align: center; }
  .dp-rail .adsense-unit ins.adsbygoogle { display: inline-block; margin: 0 auto 16px; }
  @media (max-width: 1119px) {
    .dp-grid { grid-template-columns: minmax(0, 1fr); }
    .dp-rail { display: none; }
  }
  .dp-hero { position: relative; overflow: hidden; padding: 44px 44px 38px; margin: 18px 0 22px;
    border: 1px solid #e6e8f0; border-radius: 22px;
    background: radial-gradient(720px 340px at 8% -12%, rgba(91,91,214,.16), transparent 70%),
                radial-gradient(620px 420px at 102% 18%, rgba(168,85,247,.12), transparent 72%), #fff; }
  .dp-kicker { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 600;
    letter-spacing: .04em; color: #4a4ac4; background: #eeeefc; border-radius: 999px; padding: 6px 13px; }
  .dp-kicker::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #5b5bd6;
    box-shadow: 0 0 0 3px rgba(91,91,214,.18); }
  .dp-hero h1 { margin: 18px 0 14px; font-size: clamp(28px, 4.6vw, 44px); line-height: 1.24;
    letter-spacing: -.02em; color: #1f2330; }
  .dp-hero h1 em { font-style: normal; color: #5b5bd6; }
  .dp-lead { max-width: 720px; font-size: 15.5px; line-height: 1.9; color: #5b6072; margin: 0; }
  .dp-lead b { color: #2b2e3f; font-weight: 600; }
  .dp-live { display: inline-flex; align-items: center; gap: 7px; margin-top: 16px; font-size: 12.5px;
    color: #7a8095; }
  .dp-live i { width: 7px; height: 7px; border-radius: 50%; background: #2bb673; display: inline-block;
    animation: dp-pulse 1.8s ease-out infinite; }
  @keyframes dp-pulse { 0% { box-shadow: 0 0 0 0 rgba(43,182,115,.45); } 100% { box-shadow: 0 0 0 9px rgba(43,182,115,0); } }
  @media (prefers-reduced-motion: reduce) { .dp-live i { animation: none; } }

  .dp-kpis { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; margin: 0 0 22px; }
  .dp-kpi { padding: 18px 16px 16px; border: 1px solid #e6e8f0; border-radius: 16px; background: #fff; }
  .dp-kpi.dp-kpi-main { border-color: #d9d9f6; background: linear-gradient(180deg, #f7f7ff, #fff 70%); }
  .dp-kpi b { display: block; font-size: 28px; line-height: 1.15; color: #1f2330; font-variant-numeric: tabular-nums;
    letter-spacing: -.01em; }
  .dp-kpi.dp-kpi-main b { color: #4747c2; }
  .dp-kpi span { display: block; margin-top: 6px; font-size: 12.5px; color: #5b6072; font-weight: 600; }
  .dp-kpi em { display: block; margin-top: 3px; font-style: normal; font-size: 11.5px; color: #8a8fa3; line-height: 1.5; }

  .dp-card { padding: 22px 24px 20px; margin: 0 0 22px; border: 1px solid #e6e8f0; border-radius: 18px; background: #fff; }
  .dp-card h2 { margin: 0 0 4px; font-size: 18px; line-height: 1.4; color: #1f2330; }
  .dp-sub { margin: 0 0 14px; font-size: 13px; color: #7a8095; line-height: 1.7; }
  .dp-legend { display: flex; flex-wrap: wrap; gap: 16px; margin: 0 0 8px; font-size: 12.5px; color: #5b6072; }
  .dp-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
  .dp-chart { display: block; width: 100%; height: auto; }
  .dp-chart text { font-size: 11px; fill: #8a8fa3; font-family: inherit; }
  .dp-chart .dp-val { font-size: 11.5px; fill: #4747c2; font-weight: 700; }

  .dp-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .dp-table { width: 100%; border-collapse: collapse; font-size: 13.5px; min-width: 520px; }
  .dp-table th { text-align: right; font-weight: 600; font-size: 12px; color: #7a8095; white-space: nowrap;
    padding: 9px 10px; border-bottom: 1px solid #e6e8f0; }
  .dp-table th:first-child, .dp-table td:first-child { text-align: left; }
  .dp-table td { text-align: right; padding: 8px 10px; border-bottom: 1px solid #f0f1f6; color: #2b2e3f;
    font-variant-numeric: tabular-nums; white-space: nowrap; }
  .dp-table td small { color: #9aa0b4; font-size: 11.5px; margin-left: 5px; }
  .dp-table tr.dp-today td { background: #f7f7ff; font-weight: 600; }
  .dp-tag { display: inline-block; margin-left: 6px; padding: 1px 7px; border-radius: 999px; font-size: 11px;
    font-weight: 600; color: #4747c2; background: #eeeefc; vertical-align: 1px; }
  .dp-table tfoot td { border-top: 1px solid #dfe1ec; border-bottom: 0; font-weight: 700; color: #1f2330; padding-top: 10px; }

  .dp-faq { margin: 0 0 22px; padding: 22px 24px 8px; border: 1px solid #e6e8f0; border-radius: 18px; background: #fff; }
  .dp-faq h2 { margin: 0 0 6px; font-size: 18px; color: #1f2330; }
  .dp-faq dt { margin-top: 14px; font-size: 14.5px; font-weight: 600; color: #2b2e3f; }
  .dp-faq dd { margin: 6px 0 12px; font-size: 13.5px; line-height: 1.85; color: #5b6072; }
  .dp-note { margin: 0 0 14px; font-size: 12.5px; color: #8a8fa3; line-height: 1.8; }

  @media (max-width: 960px) {
    .dp-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  @media (max-width: 640px) {
    .dp-hero { padding: 28px 22px 26px; border-radius: 18px; }
    .dp-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .dp-kpi b { font-size: 24px; }
    .dp-card, .dp-faq { padding: 18px 16px 14px; border-radius: 16px; }
  }
</style>`;

/** 近 30 天柱图：浅柱 = 访问次数 PV，深柱 = 访客人数 UV，按天并排 */
function barsChart(daily) {
  const W = 960, H = 250, PL = 46, PR = 10, PT = 14, PB = 30;
  const plotW = W - PL - PR, plotH = H - PT - PB;
  const n = daily.length || 1;
  const maxV = Math.max(1, ...daily.map(x => x.pv + x.mpv));
  // 纵轴取整：4 格好看些
  const step = niceStep(maxV / 4);
  const top = Math.max(step * 4, step * Math.ceil(maxV / step));
  const y = v => PT + plotH - (v / top) * plotH;
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = Math.round(top / 4 * i);
    const yy = y(v);
    g += `<line x1="${PL}" y1="${yy.toFixed(1)}" x2="${W - PR}" y2="${yy.toFixed(1)}" stroke="${i === 0 ? '#d9dbe8' : '#eef0f7'}" stroke-width="1" />`
      + `<text x="${PL - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`;
  }
  const slot = plotW / n;
  const bw = Math.max(3, Math.min(11, Math.floor(slot * 0.32)));
  const gap = Math.max(1, Math.round(slot * 0.06));
  let bars = '';
  daily.forEach((x, i) => {
    const pv = x.pv + x.mpv;
    const uv = x.uvAll;
    const cx = PL + slot * i + slot / 2;
    const x1 = cx - bw - gap / 2, x2 = cx + gap / 2;
    const hp = Math.max(pv ? 2 : 0, Math.round((pv / top) * plotH));
    const hu = Math.max(uv ? 2 : 0, Math.round((uv / top) * plotH));
    const base = PT + plotH;
    bars += `<g><title>${x.d} ${wdOf(x.d)} · 访问 ${fmt(pv)} 次 · 访客 ${fmt(uv)} 人 · 新增创作者 ${fmt(x.regs)} 位</title>`
      + (hp ? `<rect x="${x1.toFixed(1)}" y="${base - hp}" width="${bw}" height="${hp}" rx="2" fill="#c7c7f1" />` : '')
      + (hu ? `<rect x="${x2.toFixed(1)}" y="${base - hu}" width="${bw}" height="${hu}" rx="2" fill="#5b5bd6" />` : '')
      + '</g>';
  });
  // 横轴标签：每 5 天一个 + 今天；太挤时由步长兜底
  const every = n > 24 ? 5 : (n > 12 ? 2 : 1);
  let labels = '';
  daily.forEach((x, i) => {
    const last = i === n - 1;
    if (!last && i % every !== 0) return;
    if (!last && n - 1 - i < Math.ceil(every / 2)) return;   // 离今天太近不标，免得和「今天」叠字
    const cx = PL + slot * i + slot / 2;
    labels += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle">${last ? '今天' : mmdd(x.d)}</text>`;
  });
  return `<svg class="dp-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="最近 30 天每日访问次数与访客人数柱状图">${g}${bars}${labels}</svg>`;
}

/** 近 30 天每日新增创作者柱图（矮条） */
function regsChart(daily) {
  const W = 960, H = 118, PL = 46, PR = 10, PT = 12, PB = 24;
  const plotW = W - PL - PR, plotH = H - PT - PB;
  const n = daily.length || 1;
  const maxV = Math.max(1, ...daily.map(x => x.regs));
  const step = niceStep(maxV / 2);
  const top = Math.max(step * 2, step * Math.ceil(maxV / step));
  const y = v => PT + plotH - (v / top) * plotH;
  let g = '';
  for (let i = 0; i <= 2; i++) {
    const v = Math.round(top / 2 * i);
    const yy = y(v);
    g += `<line x1="${PL}" y1="${yy.toFixed(1)}" x2="${W - PR}" y2="${yy.toFixed(1)}" stroke="${i === 0 ? '#d9dbe8' : '#eef0f7'}" stroke-width="1" />`
      + `<text x="${PL - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`;
  }
  const slot = plotW / n;
  const bw = Math.max(4, Math.min(22, Math.floor(slot * 0.56)));
  let bars = '';
  daily.forEach((x, i) => {
    const cx = PL + slot * i + slot / 2;
    const h = x.regs ? Math.max(2, Math.round((x.regs / top) * plotH)) : 0;
    bars += `<g><title>${x.d} ${wdOf(x.d)} · 新增创作者 ${fmt(x.regs)} 位</title>`
      + (h ? `<rect x="${(cx - bw / 2).toFixed(1)}" y="${PT + plotH - h}" width="${bw}" height="${h}" rx="2" fill="#8f7be8" />` : '')
      + '</g>';
  });
  const every = n > 24 ? 5 : (n > 12 ? 2 : 1);
  let labels = '';
  daily.forEach((x, i) => {
    const last = i === n - 1;
    if (!last && i % every !== 0) return;
    if (!last && n - 1 - i < Math.ceil(every / 2)) return;
    const cx = PL + slot * i + slot / 2;
    labels += `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${last ? '今天' : mmdd(x.d)}</text>`;
  });
  return `<svg class="dp-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="最近 30 天每日新增创作者柱状图">${g}${bars}${labels}</svg>`;
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  const r = raw / p;
  const m = r <= 1 ? 1 : (r <= 2 ? 2 : (r <= 2.5 ? 2.5 : (r <= 5 ? 5 : 10)));
  return Math.max(1, Math.round(m * p));
}

function render(o) {
  const seo = o.seo;
  const base = o.base;
  const s = o.stats || {};
  const daily = Array.isArray(s.daily) ? s.daily : [];
  const pvAll = x => (x.pv || 0) + (x.mpv || 0);
  const today = daily.length ? daily[daily.length - 1] : { d: '', pv: 0, uv: 0, mpv: 0, muv: 0, uvAll: 0, regs: 0 };
  const sumPv = daily.reduce((a, x) => a + pvAll(x), 0);
  const sumUv = daily.reduce((a, x) => a + (x.uvAll || 0), 0);
  const sumReg = daily.reduce((a, x) => a + (x.regs || 0), 0);
  const nDays = daily.length || 30;
  const avgUv = Math.round(sumUv / nDays);
  const avgPv = Math.round(sumPv / nDays);
  const runDays = Number(s.runDays) || 0;
  const totalUv = Number(s.totalUv) || 0;
  const regTotal = Number(s.regTotal) || 0;
  const todayPv = pvAll(today);
  const todayUv = today.uvAll || 0;

  const title = `站点数据：最近 30 天每天的访问量与新增创作者 - ${seo.SITE_NAME}`;
  const desc = `造梦橱窗上线第 ${runDays} 天：累计 ${fmt(totalUv)} 位访客，最近 30 天日均 ${fmt(avgUv)} 位访客、${fmt(avgPv)} 次访问；公开近 30 天每日 PV、UV 与新增创作者人数，数据来自站内统计，每次打开实时更新。`;
  const faq = [
    ['这些数字是怎么统计的？', '来自造梦橱窗站内自建统计。访客（UV）按人去重：登录用户按账号算，未登录的网页访客按浏览器标识算，小程序按本机设备算；同一个人一天只算 1 位访客，反复打开会累加到「访问次数（PV）」。网页端与小程序端合并去重。'],
    ['为什么访问次数和访客人数不一样？', '「访问次数（PV）」是页面被打开的总次数，同一个人看几页就计几次；「访客（UV）」是当天来过的人数，同一个人一天只算 1 个。一个人一天最多计 50 次访问，超出部分不计入。'],
    ['数据里包含爬虫或刷量吗？', '包含爬虫、脚本在内的非真人访问已在入口拦掉，不计入统计；站长自己的访问和异常流量在排除名单里的也不计。今日数据是实时值，会在一天中继续增长，到了次日 0 点后固定。'],
    ['新增创作者是怎么算的？', '按注册时间落在当天、且不是企业认证账号的新账号计；小程序微信一键登录创建的账号同样计入。']
  ];

  const head = {
    title,
    description: desc,
    keywords: '站点数据,访问统计,近30天访问量,每日访客,造梦橱窗数据,独立开发者社区活跃度',
    canonical: base + '/data',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '站点数据' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: '造梦橱窗 · 站点数据',
        description: desc,
        url: base + '/data',
        isPartOf: { '@type': 'WebSite', name: seo.SITE_NAME, url: base + '/' }
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faq.map(([q, a]) => ({
          '@type': 'Question', name: q,
          acceptedAnswer: { '@type': 'Answer', text: a }
        }))
      }
    ]
  };

  const kpi = (val, label, hint, main) => `<div class="dp-kpi${main ? ' dp-kpi-main' : ''}"><b>${val}</b><span>${label}</span>${hint ? `<em>${hint}</em>` : ''}</div>`;
  const kpis = [
    kpi(fmt(todayUv), '今日访客（人）', '网页 + 小程序合并去重 · 实时', true),
    kpi(fmt(todayPv), '今日访问（次）', '网页 + 小程序合计', true),
    kpi(fmt(sumPv), '近 30 天访问次数', `日均 ${fmt(avgPv)} 次`, false),
    kpi(fmt(sumUv), '近 30 天访客人次', `日均 ${fmt(avgUv)} 位 · 同一人跨天重复计`, false),
    kpi(fmt(totalUv), '累计访客（人）', `开站至今 · 已运营 ${runDays} 天`, false),
    kpi(fmt(regTotal), '累计创作者（位）', `近 30 天新增 ${fmt(sumReg)} 位`, false)
  ].join('');

  const rows = daily.slice().reverse().map(x => `
          <tr${x.d === today.d ? ' class="dp-today"' : ''}>
            <td>${mmdd(x.d)}${x.d === today.d ? '<span class="dp-tag">今天</span>' : `<small>${wdOf(x.d)}</small>`}</td>
            <td>${fmt(pvAll(x))}</td>
            <td>${fmt(x.uvAll)}</td>
            <td>${fmt(x.regs)}</td>
          </tr>`).join('');

  const block = `<div id="seoContent" class="seo-wrap dp-wrap">
  ${STYLE}
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '站点数据' }])}

  <div class="dp-grid">
  <div class="dp-main">
  <header class="dp-hero">
    <span class="dp-kicker">造梦橱窗 · 站点数据</span>
    <h1>每天，都有人在这里<br /><em>发现好用的独立作品</em></h1>
    <p class="dp-lead">造梦橱窗上线第 <b>${runDays}</b> 天，累计 <b>${fmt(totalUv)}</b> 位访客来访。下面是最近 30 天<b>每一天</b>的访问次数、访客人数和新增创作者人数——数字来自站内统计，<b>不计爬虫与刷量</b>，每次打开都是实时数据。</p>
    <span class="dp-live"><i aria-hidden="true"></i>实时统计 · 数据截至 ${esc(today.d)}</span>
  </header>

  <section class="dp-kpis" aria-label="关键数据">${kpis}</section>

  <section class="dp-card">
    <h2>最近 30 天每日访问</h2>
    <p class="dp-sub">每天两根柱：浅色是当天页面被打开的次数（PV），深色是当天来过的访客人数（UV，按人去重）。鼠标停在柱子上可看当天明细。</p>
    <div class="dp-legend"><span><i style="background:#c7c7f1"></i>访问次数 PV</span><span><i style="background:#5b5bd6"></i>访客人数 UV</span></div>
    ${barsChart(daily)}
  </section>

  <section class="dp-card">
    <h2>最近 30 天每日新增创作者</h2>
    <p class="dp-sub">当天新注册、且不是企业认证账号的创作者人数（小程序微信登录创建的账号同样计入）。</p>
    ${regsChart(daily)}
  </section>

  <section class="dp-card">
    <h2>最近 30 天逐日明细</h2>
    <p class="dp-sub">按日期倒序，最新的在最上面；今日为实时值，次日 0 点后固定。</p>
    <div class="dp-scroll">
      <table class="dp-table">
        <thead><tr><th>日期</th><th>访问次数（PV）</th><th>访客（UV）</th><th>新增创作者（位）</th></tr></thead>
        <tbody>${rows}
        </tbody>
        <tfoot><tr><td>30 天合计</td><td>${fmt(sumPv)}</td><td>${fmt(sumUv)}<small>人次</small></td><td>${fmt(sumReg)}</td></tr></tfoot>
      </table>
    </div>
    <p class="dp-note" style="margin:12px 0 0">注：访客按天去重，合计为 30 天逐日相加的「人次」，同一位访客不同天来访会分别计入；累计访客为开站至今双端合并去重人数。</p>
  </section>

  <section class="dp-faq">
    <h2>关于这些数据</h2>
    ${faq.map(([q, a]) => `<dl><dt>${esc(q)}</dt><dd>${esc(a)}</dd></dl>`).join('')}
  </section>

  <section class="dp-card" style="text-align:center">
    <h2 style="margin-bottom:8px">也想让你的作品被这些人看到？</h2>
    <p class="dp-sub" style="margin-bottom:16px">造梦橱窗免费收录独立开发者自制的网站、小程序、App、软件、游戏与智能体。</p>
    <a href="/invite" style="display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:10px 22px;border-radius:11px;background:#5b5bd6;color:#fff;font-size:14px;font-weight:600;text-decoration:none">了解收录方式 →</a>
  </section>
  </div>

  <aside class="dp-rail" aria-label="谷歌广告">
    <!-- 谷歌广告位（2026-12-29 站长定）：站点数据右栏 300×250 方图 + 300×600 半页，
         槽位与酒馆 / 推广联盟右栏同码；.view-ad 由页尾 pushViewAds 在可见时排队，
         未填充时由 .adsense-unit:not(.has-ad) 收起为 0 高，不留灰板 -->
    <div class="adsense-unit view-ad" id="adsDataSide">
      <ins style="width:300px;height:250px" data-ad-client="ca-pub-5526491839331555" data-ad-slot="1506519636"></ins>
    </div>
    <div class="adsense-unit view-ad" id="adsDataHalf">
      <ins style="width:300px;height:600px" data-ad-client="ca-pub-5526491839331555" data-ad-slot="5964639395"></ins>
    </div>
  </aside>
  </div>

  <!-- 谷歌广告位：新页面必带，.view-ad 由页尾 pushViewAds 在可见时排队 -->
  <div class="adsense-unit view-ad" id="adsDataBar">
    <ins class="adsense-728" style="width:728px;height:90px" data-ad-client="ca-pub-5526491839331555" data-ad-slot="3262454437"></ins>
    <ins class="adsense-320" style="width:320px;height:100px" data-ad-client="ca-pub-5526491839331555" data-ad-slot="9301249177"></ins>
  </div>
</div>`;

  return { head, block };
}

module.exports = { render };
