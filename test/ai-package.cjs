#!/usr/bin/env node
// AI 全套文案包隔离回归：真实服务 + 临时数据 + 本地 mock（智谱 / DeepSeek），不碰线上、不调用真实模型
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const UID = 'u-aipkg-test';
const SID = 'sid-aipkg-test';
let mockMode = 'ok';
let mockCalls = 0;
let lastReq = null;
const draft = {
  intro: '这是一个帮助独立开发者整理作品资料的工具，适合正在准备上架的开发者。它可以集中保存标题、介绍、链接与推广文案，让发布过程更有条理。使用时先填写作品名称，再按提示补充资料即可。',
  introEn: 'This tool helps independent developers organize their product information. It is designed for makers preparing to publish a new project.',
  titleEn: 'Launch Notes for Indie Makers',
  summaryEn: 'Keep product details and launch copy in one place.',
  positioning: '独立开发者的作品上架资料整理工具',
  keywords: ['作品上架', '独立开发者', '推广文案', '产品介绍', '发布清单'],
  promo: { wechat: '公众号推广文案', v2ex: 'V2EX 推广文案', juejin: '掘金推广文案', x: 'X 推广文案' }
};
const mock = http.createServer((req, res) => {
  mockCalls++;
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
    res.writeHead(404); res.end('{}'); return;
  }
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', () => {
    if (mockMode === 'fail') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"mock fail"}'); return; }
    let payload;
    try { payload = JSON.parse(body); } catch { payload = {}; }
    lastReq = { url: req.url, auth: req.headers.authorization || '', body: payload };
    if (mockMode === 'reject-format' && payload.response_format) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end('{"error":{"code":"1210","message":"response_format is not supported"}}');
      return;
    }
    const content = mockMode === 'badjson' ? 'not json' : JSON.stringify(draft);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 100, completion_tokens: 100 },
      model: payload.model || 'unknown'
    }));
  });
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function eq(name, got, want) {
  if (got === want) { pass++; console.log('✓', name); }
  else { fail++; console.error('✗', name, 'got', got, 'want', want); }
}
function ok(name, cond) { eq(name, !!cond, true); }

// 清掉宿主可能带的 AI key/provider，保证每个场景只吃自己传入的环境变量
const CLEAN_ENV = {};
['AI_PACKAGE_PROVIDER', 'AI_PACKAGE_ZHIPU_KEY', 'AI_PACKAGE_ZHIPU_BASE_URL', 'AI_PACKAGE_ZHIPU_MODEL',
  'ZHIPU_API_KEY', 'ZHIPU_MODEL', 'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL',
  'AI_PACKAGE_PRICE_FEN'].forEach(k => { CLEAN_ENV[k] = ''; });

async function startServer(envExtra) {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zm94-aipkg-'));
  fs.writeFileSync(path.join(TMP, 'users.json'), JSON.stringify([
    { id: UID, username: 'aipkg_tester', nickname: '测试作者', createdAt: new Date().toISOString() },
    { id: 'u-poor', username: 'poor', nickname: '穷作者', createdAt: new Date().toISOString() }
  ]));
  fs.writeFileSync(path.join(TMP, 'sessions.json'), JSON.stringify({
    [SID]: { uid: UID, exp: Date.now() + 86400e3, iat: Date.now(), via: '' },
    'sid-poor': { uid: 'u-poor', exp: Date.now() + 86400e3, iat: Date.now(), via: '' }
  }));
  fs.writeFileSync(path.join(TMP, 'wallet-ledger.json'), JSON.stringify({ entries: [
    { id: 'wl-test-in', uid: UID, kind: 'recharge_in', bucket: 'recharge', fen: 2000, ref: 'test', note: 'test', at: Date.now() }
  ] }));
  fs.writeFileSync(path.join(TMP, 'works.json'), '[]');
  const PORT = 4200 + Math.floor(Math.random() * 600);
  const BASE = 'http://127.0.0.1:' + PORT;
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: Object.assign({}, process.env, CLEAN_ENV, {
      PORT: String(PORT), DATA_DIR: TMP, UPLOAD_DIR: path.join(TMP, 'uploads'),
      ADMIN_KEY: 'test-admin', SITE_ORIGIN: 'https://zm94.com',
      AI_PACKAGE_PRICE_FEN: '50'
    }, envExtra || {}),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let bootErr = '';
  child.stderr.on('data', d => { bootErr += d.toString(); });
  child.stdout.on('data', () => {});
  let booted = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/platforms'); if (r.ok) { booted = true; break; } } catch {}
    await sleep(250);
  }
  if (!booted) { child.kill('SIGTERM'); throw new Error('服务未启动: ' + bootErr.slice(-800)); }
  const post = (id, sid) => fetch(BASE + '/api/ai/package', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: 'sid=' + (sid === undefined ? SID : sid) },
    body: JSON.stringify({ requestId: id, title: '测试作品 整理资料', draft: '适合独立开发者的作品资料整理工具。', categories: ['效率'], types: ['Web'] })
  });
  const config = async (sid) => {
    const r = await fetch(BASE + '/api/ai/package/config', { headers: sid ? { cookie: 'sid=' + sid } : {} });
    return r.json();
  };
  return {
    TMP, BASE, child, post, config,
    stop: async () => {
      child.kill('SIGTERM');
      await sleep(300);
      try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
    }
  };
}

let passed = 0;
let total = 0;
async function scenario(name, envExtra, fn) {
  total++;
  mockMode = 'ok';
  const s = await startServer(envExtra);
  const mark = fail;
  try {
    await fn(s);
  } catch (e) {
    fail++;
    console.error('✗ [' + name + '] 异常:', e.stack || e.message);
  } finally {
    await s.stop();
  }
  if (fail === mark) passed++;
  console.log('— 场景 ' + name + '：' + (fail === mark ? '通过' : '有失败') + '\n');
}

(async () => {
  try {
    await new Promise(r => mock.listen(0, '127.0.0.1', r));
    const MOCK = 'http://127.0.0.1:' + mock.address().port;

    // ============ 场景 A：auto 优先智谱（同时配了 DeepSeek key，验证不会自动选错） ============
    await scenario('auto 优先智谱 glm-4.7-flash', {
      AI_PACKAGE_ZHIPU_KEY: 'zhipu-key-abc', AI_PACKAGE_ZHIPU_BASE_URL: MOCK + '/zhipu',
      DEEPSEEK_API_KEY: 'ds-key-xyz', DEEPSEEK_BASE_URL: MOCK + '/deepseek'
    }, async s => {
      const { post, config } = s;
      let d = await config(SID);
      eq('[智谱] 配置接口返回开启', d.enabled, true);
      eq('[智谱] provider 选 zhipu', d.provider, 'zhipu');
      eq('[智谱] providerLabel 为智谱 AI', d.providerLabel, '智谱 AI');
      eq('[智谱] 默认模型 glm-4.7-flash', d.model, 'glm-4.7-flash');
      eq('[智谱] 价格配置为 50 分', d.priceFen, 50);
      eq('[智谱] 初始余额 2000 分', d.balanceFen, 2000);

      let r = await post('req-no-auth', '');
      eq('[智谱] 未登录返回 401', r.status, 401);

      const beforeCalls = mockCalls;
      r = await post('req-del-zhipu-0001');
      d = await r.json();
      eq('[智谱] 成功生成返回 200', r.status, 200);
      eq('[智谱] 返回 providerLabel', d.providerLabel, '智谱 AI');
      eq('[智谱] 返回 model', d.model, 'glm-4.7-flash');
      eq('[智谱] 请求发往智谱 base url', lastReq.url, '/zhipu/chat/completions');
      eq('[智谱] 使用智谱 key', lastReq.auth, 'Bearer zhipu-key-abc');
      eq('[智谱] 请求 model 为 glm-4.7-flash', lastReq.body.model, 'glm-4.7-flash');
      eq('[智谱] 带 response_format json_object', lastReq.body.response_format && lastReq.body.response_format.type, 'json_object');
      eq('[智谱] 关闭 thinking', lastReq.body.thinking && lastReq.body.thinking.type, 'disabled');
      eq('[智谱] max_tokens 2800', lastReq.body.max_tokens, 2800);
      ok('[智谱] 返回完整草稿', !!(d.draft && d.draft.intro && d.draft.introEn && d.draft.keywords && d.draft.promo.wechat && d.draft.promo.x));
      eq('[智谱] 成功后余额扣 50 分', d.balance && d.balance.balanceFen, 1950);
      eq('[智谱] 真实调用模型一次', mockCalls - beforeCalls, 1);

      r = await post('req-del-zhipu-0001');
      d = await r.json();
      eq('[智谱] 同一 requestId 返回 200', r.status, 200);
      eq('[智谱] 重复请求命中幂等缓存', d.cached, true);
      eq('[智谱] 重复请求不再调模型', mockCalls - beforeCalls, 1);
      eq('[智谱] 重复请求不重复扣费', (await config(SID)).balanceFen, 1950);

      mockMode = 'fail';
      r = await post('req-del-zhipu-0002');
      d = await r.json();
      eq('[智谱] 上游失败返回 502', r.status, 502);
      eq('[智谱] 失败响应标记已退款', d.refunded, true);
      eq('[智谱] 上游失败余额原路退回', (await config(SID)).balanceFen, 1950);

      mockMode = 'badjson';
      r = await post('req-del-zhipu-0003');
      eq('[智谱] 坏 JSON 返回 502', r.status, 502);
      eq('[智谱] 坏 JSON 也退款', (await config(SID)).balanceFen, 1950);

      // 接口不认 response_format 返回 400 → 去掉该字段重试一次，同一次扣费内成功
      mockMode = 'reject-format';
      const callsBeforeRetry = mockCalls;
      r = await post('req-del-zhipu-0004');
      eq('[智谱] 400 后去掉 response_format 重试成功', r.status, 200);
      eq('[智谱] 重试场景调用模型两次', mockCalls - callsBeforeRetry, 2);
      eq('[智谱] 重试请求去掉 response_format', lastReq.body.response_format, undefined);
      eq('[智谱] 重试仍带智谱 model', lastReq.body.model, 'glm-4.7-flash');
      eq('[智谱] 重试成功只扣一次 50 分', (await config(SID)).balanceFen, 1900);

      mockMode = 'ok';
      r = await post('req-poor-0005', 'sid-poor');
      eq('[智谱] 余额不足返回 402', r.status, 402);

      const works = JSON.parse(fs.readFileSync(path.join(s.TMP, 'works.json'), 'utf8'));
      eq('[智谱] 生成过程不自动发布作品', works.length, 0);
      const ledger = JSON.parse(fs.readFileSync(path.join(s.TMP, 'wallet-ledger.json'), 'utf8')).entries;
      ok('[智谱] 钱包流水有消费记录', ledger.some(e => e.uid === UID && e.kind === 'spend'));
      ok('[智谱] 钱包流水有失败退款记录', ledger.filter(e => e.uid === UID && e.kind === 'spend_back').length >= 2);

      // 后台 AI 包装收入账：只记成功生成（幂等重放/失败退款都不计）
      const noAuth = await fetch(s.BASE + '/api/admin/ai-package/stats');
      eq('[后台收入] 无管理口令 403', noAuth.status, 403);
      const sr = await fetch(s.BASE + '/api/admin/ai-package/stats', { headers: { 'x-admin-key': 'test-admin' } });
      const st = await sr.json();
      eq('[后台收入] 后台接口 200', sr.status, 200);
      eq('[后台收入] 成功 2 次（重试成功算 1 次）', st.count, 2);
      eq('[后台收入] 累计收入 100 分', st.incomeFen, 100);
      eq('[后台收入] 今日次数 2', st.todayCount, 2);
      eq('[后台收入] 今日收入 100 分', st.todayFen, 100);
      eq('[后台收入] 今日同累计', st.weekFen, 100);
      eq('[后台收入] 最近一笔是重试成功那单', st.recent && st.recent[0] && st.recent[0].ref, 'ai-package:req-del-zhipu-0004');
      eq('[后台收入] 带模型/供应方信息', st.model, 'glm-4.7-flash');
      const incomeFile = JSON.parse(fs.readFileSync(path.join(s.TMP, 'ai-package-income.json'), 'utf8'));
      eq('[后台收入] 收入账文件 2 笔', incomeFile.length, 2);
    });

    // ============ 场景 B：显式切回 DeepSeek ============
    await scenario('AI_PACKAGE_PROVIDER=deepseek 切换', {
      AI_PACKAGE_PROVIDER: 'deepseek',
      AI_PACKAGE_ZHIPU_KEY: 'zhipu-key-abc', AI_PACKAGE_ZHIPU_BASE_URL: MOCK + '/zhipu',
      DEEPSEEK_API_KEY: 'ds-key-xyz', DEEPSEEK_BASE_URL: MOCK + '/deepseek'
    }, async s => {
      const { post, config } = s;
      let d = await config(SID);
      eq('[DS] 配置接口返回开启', d.enabled, true);
      eq('[DS] provider 选 deepseek', d.provider, 'deepseek');
      eq('[DS] providerLabel 为 DeepSeek', d.providerLabel, 'DeepSeek');
      eq('[DS] 默认模型 deepseek-flash', d.model, 'deepseek-flash');

      let r = await post('req-del-ds-0001');
      d = await r.json();
      eq('[DS] 成功生成返回 200', r.status, 200);
      eq('[DS] 返回 providerLabel', d.providerLabel, 'DeepSeek');
      eq('[DS] 返回 model', d.model, 'deepseek-flash');
      eq('[DS] 请求发往 DeepSeek base url', lastReq.url, '/deepseek/chat/completions');
      eq('[DS] 使用 DeepSeek key', lastReq.auth, 'Bearer ds-key-xyz');
      eq('[DS] 请求 model 为 deepseek-flash', lastReq.body.model, 'deepseek-flash');
      eq('[DS] 带 response_format json_object', lastReq.body.response_format && lastReq.body.response_format.type, 'json_object');
      eq('[DS] 关闭 thinking', lastReq.body.thinking && lastReq.body.thinking.type, 'disabled');
      eq('[DS] 成功后余额扣 50 分', d.balance && d.balance.balanceFen, 1950);

      r = await post('req-del-ds-0001');
      d = await r.json();
      eq('[DS] 重复请求命中幂等缓存', d.cached, true);
      eq('[DS] 重复请求不重复扣费', (await config(SID)).balanceFen, 1950);

      mockMode = 'fail';
      r = await post('req-del-ds-0002');
      d = await r.json();
      eq('[DS] 上游失败返回 502', r.status, 502);
      eq('[DS] 失败响应标记已退款', d.refunded, true);
      eq('[DS] 上游失败余额原路退回', (await config(SID)).balanceFen, 1950);
    });

    // ============ 场景 C：auto 只配 DeepSeek key（没配智谱） → 自动退到 DeepSeek ============
    await scenario('auto 只有 DeepSeek key', {
      DEEPSEEK_API_KEY: 'ds-key-only', DEEPSEEK_BASE_URL: MOCK + '/deepseek-only'
    }, async s => {
      const d = await s.config(SID);
      eq('[auto-DS] 开启', d.enabled, true);
      eq('[auto-DS] provider 退到 deepseek', d.provider, 'deepseek');
      eq('[auto-DS] providerLabel 为 DeepSeek', d.providerLabel, 'DeepSeek');
      const r = await s.post('req-del-ds-only-0001');
      eq('[auto-DS] 成功生成返回 200', r.status, 200);
      eq('[auto-DS] 请求发往 DeepSeek', lastReq.url, '/deepseek-only/chat/completions');
    });

    // ============ 场景 D：两把 key 都没配 → 关闭 ============
    await scenario('未配置任何 key', {}, async s => {
      const d = await s.config(SID);
      eq('[无key] 配置返回未开启', d.enabled, false);
      const r = await s.post('req-del-none-0001');
      eq('[无key] 生成接口返回 503', r.status, 503);
    });
  } catch (e) {
    fail++;
    console.error('✗ 异常:', e.stack || e.message);
  } finally {
    await new Promise(r => mock.close(r));
    await sleep(200);
  }
  console.log(`\n结果 ${pass}/${pass + fail}（场景通过 ${passed}/${total}）`);
  process.exit(fail ? 1 : 0);
})();
