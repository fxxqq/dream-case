// 作品固定链接候选词（2026-12-10）
// 只负责「从标题 / 英文名 / 关键词 / 简介里造词」，不判断能不能用——
// 可用性统一交给 server.js 的 workSlugParse：保留词、已注册、老链接、墓碑、敏感词只有一份口径，
// 候选词和真正落库的判定就不会打架。拼音表复用站内搜索那份（构建期生成，运行时零依赖）。
const { PY } = require('./pinyin-dict');

const MAX_TEXT = 1200;   // 简介可能很长，只取前面这段：好词一般都在开头
const MAX_CJK = 6;       // 连续汉字最多取 6 个，再长拼出来没人念得完
// 候选仍只推 7 位以上：3–6 位虽已按长度开卖，但 1000–10000 盏不便宜，不主动诱导一键花大钱（2026-12-10）
const MIN_LEN = 7;

// 英文里的功能词不该当地址推荐：it / and / with 这种既不好记也没有识别度
const STOPWORD = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'you', 'your', 'are', 'was', 'were',
  'can', 'use', 'using', 'into', 'out', 'has', 'have', 'had', 'but', 'not', 'all', 'any',
  'one', 'two', 'more', 'about', 'when', 'how', 'what', 'which', 'will', 'make', 'made',
  'over', 'under', 'than', 'then', 'also', 'just', 'get', 'got', 'our', 'its', 'they'
]);

function sourceParts(src) {
  const kw = Array.isArray(src.keywords) ? src.keywords.join(' ') : (src.keywords || '');
  return [
    ['title', src.title, 0],
    ['titleEn', src.titleEn, 0.4],
    ['keywords', kw, 1],
    ['prompt', src.prompt, 2]
  ].filter(x => x[1]).map(([kind, text, weight]) => [kind, String(text).slice(0, MAX_TEXT), weight]);
}

function workSlugSuggestions(src, valid, limit = 6) {
  const out = [];
  const seen = new Set();
  const add = (slug, score) => {
    const s = String(slug || '').trim().toLowerCase();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push({ slug: s, score });
  };

  for (const [, text, weight] of sourceParts(src || {})) {
    // 汉字连段与英文/数字连段分开处理：拼音只拼汉字，英文原样留着
    const runs = text.toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]+/g) || [];
    for (const run of runs) {
      if (/^[a-z0-9]+$/.test(run)) {
        if (run.length >= MIN_LEN && run.length <= 24 && !STOPWORD.has(run)) add(run, weight);
        continue;
      }
      const chars = Array.from(run);
      // 长串多半是简介里的整句话，硬拼前 6 个字只会得到「yigebangni」这种垃圾；只用短词组
      if (chars.length > MAX_CJK) continue;
      const reads = chars.map(ch => {
        const r = PY.get(ch);
        return r && r[0] ? r[0] : '';
      });
      if (reads.some(r => !r)) continue;              // 生僻字没读音，跳过整段，别拼出半个词
      // 只给全拼：声母缩写大多不足 7 位，服务端本来也不放行，别摆着让人白点
      for (let n = 2; n <= chars.length; n++) {
        const full = reads.slice(0, n).join('');
        if (full.length >= MIN_LEN && full.length <= 24) add(full, weight + 0.5 + (n - 2) * 0.05);
      }
    }
  }

  // 短而像词的优先；特别长的全拼往后排（8 个字符附近最顺手）
  const rank = x => x.score + Math.abs(x.slug.length - 8) * 0.03;
  out.sort((a, b) => rank(a) - rank(b));
  return out
    .filter(x => (typeof valid === 'function' ? valid(x.slug) : true))
    .slice(0, Math.max(1, Math.min(limit, 8)))
    .map(x => x.slug);
}

module.exports = { workSlugSuggestions };
