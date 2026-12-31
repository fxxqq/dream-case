function setupUploadForm() {
  const form = $('uploadForm');
  const newCatInput = $('newCategoryInput');
  const MAX_GALLERY = 9;          // 服务端宣传图上限（详情页除封面外最多 9 张）
  const MAX_GALLERY_ITEMS = 10;   // 上传列表总容量：第 1 张自动当封面 + 9 张宣传图
  // 2026-12-23 站长反馈「没验证手机提示不明显」：当前登录账号在发布前缺手机号核验时置 true，
  // 顶部核验提示卡 + 底部操作条状态同时提示，避免「必填都齐了，可以发布」误导用户点了才知道要核验。
  let pubNeedVerify = false;
  // 编辑老作品时记下原始介绍：提交校验只在「这次改过介绍」时才卡 80 字，老薄页改个链接不会被卡死。
  let editOrigPrompt = '';
  // 作品介绍有效字数：去掉 Markdown 标记后的纯文本长度，与服务端 md.plain / seo.isThinWork 的 80 字门槛同一口径。
  const introPlainLen = s => {
    const raw = String(s || '');
    let t = raw;
    try {
      if (window.MiniMd && typeof window.MiniMd.plain === 'function') t = window.MiniMd.plain(raw);
      else t = raw.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#*`>_~]/g, '');
    } catch { /* 退回原文计数 */ }
    return t.replace(/\s+/g, '').length;
  };

  // ---- 英文版折叠块（2026-12-03 /en）----
  // 站长口径：checkbox 默认不选，勾了才展开英文标题/摘要/介绍三栏；选填，
  // 没填的字段英文面（/en）回落中文原文。回填/复位都走这两个函数，别散着写。
  const enToggleEl = document.getElementById('enToggle');
  const enFieldsEl = document.getElementById('enFields');
  if (enToggleEl && enFieldsEl) {
    enToggleEl.addEventListener('change', () => { enFieldsEl.hidden = !enToggleEl.checked; });
  }
  // 回填：src 里带任一英文字段就勾选展开；全空保持默认收起（新投稿/没存过英文的作品）
  function fillEnFields(src) {
    if (!enToggleEl || !enFieldsEl) return;
    const v = k => String((src && src[k]) || '').trim();
    const has = v('titleEn') || v('summaryEn') || v('introEn');
    enToggleEl.checked = !!has;
    enFieldsEl.hidden = !has;
    if (form.titleEn) form.titleEn.value = v('titleEn');
    if (form.summaryEn) form.summaryEn.value = v('summaryEn');
    if (form.introEn) form.introEn.value = v('introEn');
  }
  function resetEnFields() {
    if (!enToggleEl || !enFieldsEl) return;
    enToggleEl.checked = false;
    enFieldsEl.hidden = true;
  }

  // ---- 作品形态（多选）----
  function selectedTypes() {
    return [...form.querySelectorAll('input[name="types"]:checked')].map(i => i.value);
  }
  function setSelectedTypes(list) {
    const want = (list || []).slice();
    // 允许中途全部取消（换思路时先清空再挑），提交时才校验「必选一个」
    form.querySelectorAll('input[name="types"]').forEach(i => { i.checked = want.indexOf(i.value) !== -1; });
    applyTypeFields();
  }
  // ---- 应用分类（多选，最多 3 个）----
  const catPicker = $('catPicker');
  const catHint = $('catHint');
  let pickedCats = []; // 有序：第 0 个为主分类（先点先得）
  function selectedCats() { return pickedCats.slice(); }
  function markCatOrder() {
    if (!catPicker) return;
    catPicker.querySelectorAll('label.type-opt').forEach(lbl => {
      const cb = lbl.querySelector('input[name="cats"]');
      const span = lbl.querySelector('span');
      if (!cb || !span) return;
      const old = span.querySelector('.cat-idx');
      if (old) old.remove();
      const idx = pickedCats.indexOf(cb.value);
      lbl.classList.toggle('is-main', idx === 0);
      if (idx !== -1) {
        const b = document.createElement('i');
        b.className = 'cat-idx';
        b.textContent = idx === 0 ? '主' : String(idx + 1);
        span.appendChild(b);
      }
    });
  }
  function updateCatHint() {
    if (!catHint) return;
    const n = pickedCats.length;
    const base = n ? `已选 ${n}/${MAX_CATS} 个，主分类：${pickedCats[0]}` : `最多选择 ${MAX_CATS} 个，先点的是主分类`;
    // 选了「个人站」时顺带提示怎么投才不被退回（判定标准见投稿指南第 4 条）
    catHint.textContent = pickedCats.includes('个人站')
      ? `${base} · 封面用首页首屏截图，介绍写清「为解决什么问题而做」`
      : base;
  }
  function renderCatPicker() {
    if (!catPicker) return;
    const checked = selectedCats();
    catPicker.innerHTML = CATEGORIES.filter(c => c !== '全部').map(c =>
      `<label class="type-opt"><input type="checkbox" name="cats" value="${escapeHtml(c)}"${checked.includes(c) ? ' checked' : ''} /><span>${escapeHtml(c)}</span></label>`
    ).join('')
    + `<button type="button" class="type-opt cat-add" id="catAddBtn" title="创建并选择新分类"><span>＋ 新分类</span></button>`;
    const addBtn = $('catAddBtn');
    if (addBtn) addBtn.onclick = e => {
      e.preventDefault();
      newCatInput.style.display = 'block';
      newCatInput.focus();
    };
    markCatOrder();
  }
  function setCats(list) {
    const want = (list || []).filter(c => CATEGORIES.includes(c)).slice(0, MAX_CATS);
    pickedCats = want.slice();
    form.querySelectorAll('input[name="cats"]').forEach(i => { i.checked = want.includes(i.value); });
    markCatOrder();
    updateCatHint();
  }
  catPicker.addEventListener('change', e => {
    if (e.target.name !== 'cats') return;
    if (e.target.checked) {
      if (!pickedCats.includes(e.target.value)) {
        if (pickedCats.length >= MAX_CATS) {
          e.target.checked = false;
          showToast(`最多选择 ${MAX_CATS} 个应用分类`, undefined, 'err');
          return;
        }
        pickedCats.push(e.target.value);
      }
    } else {
      pickedCats = pickedCats.filter(c => c !== e.target.value);
    }
    markCatOrder();
    updateCatHint();
  });

  // ---- 搜索关键词（作者可增删的标签）----
  // 三条交互约定：
  //   1) 标题 / 分类填好后，没配过关键词就悄悄按它们配几个（不打断填写）
  //   2) 作者一旦动过手（加过、删过），就不再自动生成 —— 别跟人抢方向盘
  //   3) 「自动生成」是显式动作：按当前内容重算一份整组替换，作者不满意再改
  const kwChips = $('kwChips');
  const kwInput = $('kwInput');
  const kwHidden = $('kwHidden');
  const KW_MAX_UI = 6;
  const KW_MAXLEN_UI = 12;
  let kwList = [];
  let kwTouched = false;   // 作者动过手（增删）→ 不再自动补
  let kwSig = '';          // 上次自动生成时的「标题|分类」签名，避免每敲一个字都请求

  function syncKw() {
    if (kwHidden) kwHidden.value = JSON.stringify(kwList);
    if (kwChips) {
      kwChips.innerHTML = kwList.map((k, i) =>
        `<span class="kw-chip"><b>${escapeHtml(k)}</b><button type="button" data-kw="${i}" aria-label="删除关键词">✕</button></span>`
      ).join('');
    }
  }
  function setKeywords(list) {
    kwList = (list || []).map(x => String(x == null ? '' : x).trim()).filter(Boolean).slice(0, KW_MAX_UI);
    syncKw();
  }
  function addKeyword(word) {
    const k = String(word || '').replace(/[<>]/g, '').trim().slice(0, KW_MAXLEN_UI);
    if (!k) return;
    if (kwList.some(x => x.toLowerCase() === k.toLowerCase())) return;
    if (kwList.length >= KW_MAX_UI) { showToast(`最多 ${KW_MAX_UI} 个关键词`, undefined, 'err'); return; }
    kwList.push(k);
    kwTouched = true;
    syncKw();
  }
  function commitKwInput() {
    const raw = (kwInput && kwInput.value || '').trim();
    if (!raw) return;
    raw.split(/[,，、\s]+/).filter(Boolean).forEach(addKeyword);
    kwInput.value = '';
  }
  if (kwChips) kwChips.addEventListener('click', e => {
    const btn = e.target.closest('button[data-kw]');
    if (!btn) return;
    kwList.splice(Number(btn.dataset.kw), 1);
    kwTouched = true;
    syncKw();
  });
  if (kwInput) {
    kwInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，' || e.key === '、') {
        e.preventDefault();
        commitKwInput();
      } else if (e.key === 'Backspace' && !kwInput.value && kwList.length) {
        // 空输入框里退格 = 删掉最后一个胶囊（标签输入的常规手感）
        kwList.pop();
        kwTouched = true;
        syncKw();
      }
    });
    kwInput.addEventListener('blur', commitKwInput);
  }
  // ---- 标题两框合一 ----
  // 表单里是「作品名字 wname（最长 20，汉字/全角算 2）+ 一句话介绍 wtag（≤20 字）」两个框，
  // 存库仍是一个 title 字段：提交/存草稿时拼成「名字 介绍」。
  // 分隔符只用一个空格，不用标点：卡片标题少一个字符更短，读起来也不像句子被截断。
  const TITLE_SEP = ' ';
  function workTitleVal() {
    const n = ((form.wname && form.wname.value) || '').trim();
    const t = ((form.wtag && form.wtag.value) || '').trim();
    return n + (t ? TITLE_SEP + t : '');
  }
  // 编辑/草稿回填：整条标题进「作品名字」框、介绍框留空 —— 哪儿该断由作者自己切，
  // 渲染时不再猜。传作品对象时优先用存下来的拆分（w.titleName / w.titleTag），
  // 这样作者手切的两行下次打开、前台卡片都还原得住；传字符串（极速填写 / AI 识别）照旧整条进名字框。
  // 注意：名字框不再用 HTML maxlength（它只数字符、数不了宽度），加权上限由下面的 input 监听把关，
  // 程序带入的超长老值不截断，保存原样保留（服务端保存标题时还有同口径兜底）。
  // 名字上限（2026-11-13）：最长 20，汉字/全角算 2、其他算 1。
  const WNAME_MAX = 20;
  const WIDE_RE = /[\u2E80-\u9FFF\uAC00-\uD7A3\uF900-\uFAFF\uFF00-\uFFEF]/;
  const wideLen = s => { let n = 0; for (const ch of String(s)) n += WIDE_RE.test(ch) ? 2 : 1; return n; };
  const wideSlice = (s, max) => {
    let n = 0, out = '';
    for (const ch of String(s)) {
      const w = WIDE_RE.test(ch) ? 2 : 1;
      if (n + w > max) break;
      n += w; out += ch;
    }
    return out;
  };
  if (form.wname) form.wname.addEventListener('input', () => {
    if (wideLen(form.wname.value) > WNAME_MAX) form.wname.value = wideSlice(form.wname.value, WNAME_MAX);
  });
  function fillWorkTitle(w) {
    const src = (w && typeof w === 'object') ? w : { title: w };
    // maxlength（名字 20 加权 / 介绍 20）只管手输；回填的老标题可能超上限，
    // 临时把上限放宽到当前长度，否则作者改名字尾巴时键盘敲不进字（值已顶满上限）。
    const put = (el, v, max) => {
      if (!el) return;
      el.value = v;
      el.maxLength = Math.max(max, v.length);
    };
    put(form.wname, String(src.titleName || src.title || '').trim(), WNAME_MAX);
    put(form.wtag, String(src.titleTag || '').trim(), 20);
  }
  // 极速填写 / AI 识别：外部页面标题常是「名字 介绍」拼法，帮作者预切一刀（填的是新表单，
  // 作者会过目再提交）。只认空格且第二段以中文开头，防「敲敲键 KeyQiao，…」「OB Commander」被切半。
  // 名字段放宽到加权 20（汉字算 2），与新上限一致；超加权 20 的第一段不认，整条进名字框。
  function splitWorkTitle(t) {
    const s = String(t || '').trim();
    const m = s.match(/^([^\s-]{1,20})\s+(.{1,20})$/);
    if (m && CJK_RE.test(m[2][0]) && (CJK_RE.test(m[1]) || m[1].length >= 3) && wideLen(m[1]) <= WNAME_MAX) return [m[1], m[2]];
    return [s, ''];
  }

  // 关键词建议：服务端纯规则生成（见 keywords.js），不花 AI 额度
  async function suggestKeywords(force) {
    const title = workTitleVal();
    const prompt = (form.prompt.value || '').trim();
    const cats = selectedCats();
    const sig = title + '|' + cats.join('/');
    if (!title && !prompt && !cats.length) return;
    if (!force && (sig === kwSig || kwTouched || kwList.length)) return;
    kwSig = sig;
    try {
      const r = await fetch('/api/work/keywords', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, prompt: prompt, positioning: ((form.positioning && form.positioning.value) || '').trim(), categories: cats, types: selectedTypes() })
      });
      if (!r.ok) return;
      const d = await r.json();
      const list = Array.isArray(d.keywords) ? d.keywords : [];
      if (!list.length) return;
      if (force) {
        setKeywords(list);
        kwTouched = false;
        showToast(`已按标题和分类配了 ${list.length} 个关键词，可改可删`);
      } else if (!kwTouched && !kwList.length) {
        setKeywords(list);
      }
    } catch { /* 生成失败就留空，服务端提交时还会再配一次 */ }
  }
  // 标题失焦时悄悄配一次（只在还没配过、作者也没手动改过时生效）
  ['wname', 'wtag'].forEach(k => {
    if (form[k]) form[k].addEventListener('blur', () => { if (!kwTouched && !kwList.length) suggestKeywords(false); });
  });
  const kwRegenBtn = $('kwRegen');
  if (kwRegenBtn) kwRegenBtn.addEventListener('click', () => suggestKeywords(true));
  // 新分类：回车确认后先创建，再自动勾选
  newCatInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); confirmNewCat(); }
  });
  newCatInput.addEventListener('blur', () => { if (!newCatInput.value.trim()) newCatInput.style.display = 'none'; });
  async function confirmNewCat() {
    const name = newCatInput.value.trim();
    if (!name) { newCatInput.style.display = 'none'; return; }
    try {
      const r = await fetch('/api/categories', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        if (err.error !== '分类已存在') { showToast(err.error || '新增分类失败', undefined, 'err'); return; }
      }
      await loadCategories(); // 内部会重新渲染胶囊
      const box = [...form.querySelectorAll('input[name="cats"]')].find(i => i.value === name);
      if (box) {
        if (!box.checked && pickedCats.length >= MAX_CATS) {
          showToast(`最多选择 ${MAX_CATS} 个应用分类`, undefined, 'err');
        } else {
          box.checked = true;
          if (!pickedCats.includes(name)) pickedCats.push(name);
        }
      }
      markCatOrder();
      updateCatHint();
      newCatInput.style.display = 'none';
      newCatInput.value = '';
    } catch { showToast('新增分类失败', undefined, 'err'); }
  }
  renderCatPickerFn = renderCatPicker;
  renderCatPicker();

  // ---- 1 分钟极速填写：粘贴介绍 / 从网址读取，都只回填候选值，绝不自动提交 ----
  // 2026-11-18 形态不再默认勾 Web：极速填写只在形态全空时自动填，勾过就不抢，
  // 所以不再需要记录「用户碰过形态」的标记。
  const typePickerBox = $('typePicker');
  const aiFillBox = $('aiFillBox');
  const aiFillToggle = $('aiFillToggle');
  const aiFillBody = $('aiFillBody');
  const aiFillText = $('aiFillText');
  const aiFillUrl = $('aiFillUrl');
  const aiFillGh = $('aiFillGh');
  const aiFillAs = $('aiFillAs');
  const aiFillGo = $('aiFillGo');
  const aiFillStatus = $('aiFillStatus');
  const aiFillOverwrite = $('aiFillOverwrite');
  const aiFillCover = $('aiFillCover');
  const aiFillCoverBtn = $('aiFillCoverBtn');
  if (aiFillBox && aiFillToggle && aiFillBody && aiFillGo && aiFillText && aiFillUrl && aiFillGh && aiFillAs) {
    let aiMode = 'url';
    let pendingCover = null;
    const aiStatus = (msg, kind) => {
      aiFillStatus.textContent = msg || '';
      aiFillStatus.className = 'ai-fill-status' + (kind ? ' is-' + kind : '');
    };
    const flash = el => {
      if (!el) return;
      el.classList.remove('ai-fill-flash');
      void el.offsetWidth;              // 强制重排，连续识别时动画能重播
      el.classList.add('ai-fill-flash');
    };
    // 页签顺序：网址 / GitHub 仓库 / App Store / 粘贴介绍；默认停在「从网址读取」（2026-11-19）
    const activeInput = () => aiMode === 'gh' ? aiFillGh : (aiMode === 'as' ? aiFillAs : (aiMode === 'url' ? aiFillUrl : aiFillText));
    const setMode = (mode, doFocus) => {
      aiMode = mode === 'gh' ? 'gh' : (mode === 'url' ? 'url' : (mode === 'as' ? 'as' : 'text'));
      document.querySelectorAll('.ai-fill-tab').forEach(b => {
        const on = b.dataset.aimode === aiMode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
      $('aiFillPaneText').hidden = aiMode !== 'text';
      $('aiFillPaneUrl').hidden = aiMode !== 'url';
      $('aiFillPaneGh').hidden = aiMode !== 'gh';
      $('aiFillPaneAs').hidden = aiMode !== 'as';
      aiFillGo.textContent = aiMode === 'url' ? urlActionLabel(aiFillUrl.value.trim())
        : (aiMode === 'gh' ? '读取仓库并填表' : (aiMode === 'as' ? '读取 App Store 并填表' : '识别并回填'));
      aiStatus('');
      aiFillCover.hidden = true;
      pendingCover = null;
      if (doFocus) activeInput().focus();
    };
    aiFillToggle.addEventListener('click', () => {
      const open = aiFillBody.hidden;
      aiFillBody.hidden = !open;
      aiFillBox.classList.toggle('is-open', open);
      aiFillToggle.setAttribute('aria-expanded', String(open));
      if (open) activeInput().focus();
    });
    document.querySelectorAll('.ai-fill-tab').forEach(btn => btn.addEventListener('click', () => {
      setMode(btn.dataset.aimode, true);
    }));
    // 网址框里贴的是 GitHub 仓库 / App Store 应用 / TapTap 游戏 → 按钮文案跟着变
    aiFillUrl.addEventListener('input', () => {
      if (aiMode !== 'url') return;
      aiFillGo.textContent = urlActionLabel(aiFillUrl.value.trim());
    });
    // 把服务端的候选值写进表单；网址模式额外填网站地址，并把 og:image 留给用户自己决定要不要当封面
    const applyFill = d => {
      const overwrite = !!(aiFillOverwrite && aiFillOverwrite.checked);
      const applied = [], skipped = [];
      const put = (label, el, val) => {
        if (!val || !el) return;
        if (!overwrite && el.value.trim()) { skipped.push(label); return; }
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true })); // 草稿 / Markdown 预览同步
        flash(el);
        applied.push(label);
      };
      // 名称可能自带「名字，介绍」结构，能拆就拆进两个框，拆不开整段落名字框
      {
        const parts = splitWorkTitle(d.name || '');
        if (parts[1]) {
          put('作品名字', form.wname, parts[0]);
          put('一句话介绍', form.wtag, parts[1]);
        } else {
          put('作品名字', form.wname, d.name || '');
        }
      }
      put('作品介绍', form.prompt, d.summary || '');
      if (Array.isArray(d.categories) && d.categories.length) {
        if (!overwrite && selectedCats().length) skipped.push('应用分类');
        else { setCats(d.categories); applied.push('应用分类'); flash($('catPicker')); }
      }
      const curTypes = selectedTypes();
      // 2026-11-18 起形态不预选：全空才自动填；用户勾过（或草稿带出）就不抢，要替换请勾「覆盖」
      if (Array.isArray(d.types) && d.types.length) {
        if (!overwrite && curTypes.length) skipped.push('作品形态');
        else { setSelectedTypes(d.types); applied.push('作品形态'); flash(typePickerBox); }
      }
      // 关键词：AI 识别时按识别出来的名字 / 简介配的词，勾了「覆盖」就整组替换
      if (Array.isArray(d.keywords) && d.keywords.length) {
        if (!overwrite && kwList.length) skipped.push('搜索关键词');
        else { setKeywords(d.keywords); kwTouched = true; applied.push('搜索关键词'); flash($('kwEditor')); }
      }
      if (d.site && d.site.url) {
        // 链接落哪个框：勾了 Web 进「网站地址」；形态是 iOS / Android 等时进对应平台的链接框
        // （App Store 链接读取回填的就是这条支路，types 已是 ['iOS']，链接框已随形态重渲染）
        const linkInput = form.querySelector('input[data-ltype="Web"]') || form.querySelector('input[data-ltype]');
        if (linkInput) {
          if (!overwrite && linkInput.value.trim()) skipped.push(linkInput.dataset.ltype === 'Web' ? '网站地址' : '作品链接');
          else {
            linkInput.value = d.site.url;
            linkInput.dispatchEvent(new Event('input', { bubbles: true }));
            flash(linkInput);
            applied.push(linkInput.dataset.ltype === 'Web' ? '网站地址' : '作品链接');
          }
        }
      }
      // 产品主页（选填）：App Store 读取会带回开发者网站；Web 读取时产品主页就是作品网址，不重复回填
      if (d.officialSite && form.site) {
        if (!overwrite && String(form.site.value || '').trim()) skipped.push('产品主页');
        else {
          form.site.value = d.officialSite;
          form.site.dispatchEvent(new Event('input', { bubbles: true }));
          flash(form.site);
          applied.push('产品主页');
        }
      }
      const bits = [];
      if (applied.length) bits.push('已回填：' + applied.join('、') + '。');
      if (skipped.length) bits.push('已填的 ' + skipped.join('、') + ' 保持不变，想替换请勾「覆盖已填内容」。');
      if (Array.isArray(d.missing) && d.missing.length) bits.push('没认出来：' + d.missing.join('、') + '，留空了自己填。');
      if (d.degraded) bits.push('AI 暂不可用（' + (d.reason || '已降级') + '），这版是关键词粗识别，请重点核对。');
      if (d.notice) bits.push(d.notice + '。');
      if (d.cover && d.cover.dataUrl) bits.push('检测到网站图片，可点「用网站图片做封面」。');
      if (!applied.length && !skipped.length) bits.push('没提取到可用信息，手动填一下吧。');
      bits.push('没替你提交，检查完再点下面的按钮。');
      aiStatus(bits.join(''), d.degraded ? 'warn' : 'ok');
      pendingCover = d.cover && d.cover.dataUrl ? d.cover : null;
      aiFillCover.hidden = !pendingCover;
    };
    if (aiFillCoverBtn) aiFillCoverBtn.addEventListener('click', () => {
      if (!pendingCover) return;
      fetch(pendingCover.dataUrl).then(r => r.blob()).then(blob => {
        const mime = pendingCover.mime || 'image/jpeg';
        const ext = mime.split('/')[1].replace('jpeg', 'jpg');
        const file = new File([blob], 'website-cover.' + ext, { type: mime });
        if (galleryItems.length >= MAX_GALLERY_ITEMS) {
          showToast(`作品图片最多 ${MAX_GALLERY_ITEMS} 张，先删一张再试`, undefined, 'err');
          return;
        }
        // 插到列表第 0 位 → 自动成为首图/封面
        galleryItems.unshift({ kind: 'new', file, src: URL.createObjectURL(file) });
        renderGalleryPreviews();
        syncCoverFromGallery();
        aiFillCover.hidden = true;
        showToast('已把网站图片加为首图（封面），建议换成首页截图', undefined, 'ok');
      }).catch(() => showToast('封面读取失败，请手动上传', undefined, 'err'));
    });
    // ---- GitHub 仓库读取（2026-11-16，与后台同一套口径）----
    // 走服务端 /api/work/github-preview 代取：浏览器直连 GitHub API 会被出口 IP 限流（403），
    // 后台 20:3x 已经踩过一次。只认 github.com，正则写死域名，防止拼出别的请求目标。
    // 名字默认取仓库名，README 大标题不一样只在状态栏报出来，作者自己改。
    function parseGithubRepo(raw) {
      const s = String(raw || '').trim().replace(/\.git$/i, '');
      let m = s.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:[/?#].*)?$/i);
      if (!m) m = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
      return m ? { owner: m[1], repo: m[2] } : null;
    }
    // App Store 应用详情页（2026-11-18）：apps.apple.com/<国家>/app/<名字>/id数字。
    // 只做识别改按钮文案，实际读取全在服务端 /api/work/parse-url 里分流。
    const parseAppStore = raw =>
      !!String(raw || '').trim().match(/^https?:\/\/apps\.apple\.com\/[a-z]{2}\/app\/(?:[^/]+\/)?id\d{6,12}(?:[/?#].*)?$/i);
    // TapTap 游戏详情页（2026-12-07）：www.taptap.cn / taptap.com 的 /app/纯数字。
    // 同样只识别改按钮文案，读取走服务端 parse-url 的 TapTap 分支（JSON-LD）。
    const parseTapTap = raw =>
      !!String(raw || '').trim().match(/^https?:\/\/(?:www\.)?taptap\.(?:cn|com)\/app\/\d{3,12}(?:[/?#].*)?$/i);
    // 网址框按贴进来的链接决定按钮说什么，别让人点了才发现走的是哪条通道
    const urlActionLabel = v => parseGithubRepo(v) ? '读取仓库并填表'
      : parseAppStore(v) ? '读取 App Store 并填表'
      : parseTapTap(v) ? '读取 TapTap 游戏并填表' : '读取网站并填表';
    // 后台那套「定位句 / 一眼看懂」不在这里自动跑：前台本来就有单独的 AI 帮写按钮，
    // 一次点击连发三个模型请求既慢又费额度，作者想补自己点更清楚。
    function applyGithub(g) {
      const overwrite = !!(aiFillOverwrite && aiFillOverwrite.checked);
      applyFill({
        name: g.repoName || '',
        summary: g.summary || '',
        site: g.site ? { url: g.site } : null,
        categories: g.categories || [],
        types: g.types || [],
        keywords: g.keywords || [],
        degraded: !!g.parseDegraded
      });
      // 一句话介绍：README 简介前 20 字，只填空栏（不抢 splitWorkTitle 的拆分结果）
      if (form.wtag && !String(form.wtag.value || '').trim()) {
        const tag = String(g.summary || '').slice(0, 20);
        if (tag) {
          form.wtag.value = tag;
          form.wtag.dispatchEvent(new Event('input', { bubbles: true }));
          flash(form.wtag);
        }
      }
      // 产品主页取仓库 About 里的 Website，不拿仓库地址顶替（没填就留空让作者补）
      if (g.site && form.site && (overwrite || !String(form.site.value || '').trim())) {
        form.site.value = g.site;
        form.site.dispatchEvent(new Event('input', { bubbles: true }));
        flash(form.site);
      }
      // GitHub 仓库＝公开源码：先勾开源露出源码地址栏（change 会触发 updateRepoField），再填仓库
      const osOn = form.querySelector('input[name="openSource"][value="1"]');
      if (osOn && !osOn.checked) {
        osOn.checked = true;
        osOn.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (form.repo && (overwrite || !String(form.repo.value || '').trim())) {
        form.repo.value = g.repoUrl || '';
        form.repo.dispatchEvent(new Event('input', { bubbles: true }));
        flash(form.repo);
      }
      const notes = [];
      if (g.readmeTitle && g.readmeTitle !== g.repoName) notes.push(`README 标题是「${g.readmeTitle}」，这里默认填了仓库名「${g.repoName}」，想换就改「作品名字」。`);
      if (g.about && g.summary !== g.about) notes.push(`仓库 About：${g.about}`);
      if (!g.homepage) notes.push('仓库没填 Website，产品主页留空自己补。');
      if (!g.readmeOk) notes.push('README 没读到简介，简介用的是仓库 About，重点核对。');
      if (g.parseDegraded) notes.push('AI 解析没连上，分类/形态/关键词是本地词表粗识别，重点核对。');
      notes.push('已按开源填好源码仓库，不想标开源可以改回去。');
      aiFillStatus.textContent += ' ' + notes.join(' ');
      aiFillStatus.className = 'ai-fill-status is-warn';
    }
    // ---- 读取进度卡：已用秒数 + 步骤清单 + 顶部细进度条 ----
    // 接口是一次性返回、拿不到真实进度，所以步骤推进按典型耗时模拟：
    // 网址模式下抓网页通常几秒内完成，之后主要在等 AI；收到响应立刻全部打勾。
    const aiProgress = $('aiFillProgress');
    const aiProgressBar = $('aiProgressBar');
    const aiProgressTitle = $('aiProgressTitle');
    const aiProgressTime = $('aiProgressTime');
    const aiProgressSteps = $('aiProgressSteps');
    let progressTimer = null;
    const stopProgress = () => {
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      if (aiProgress) aiProgress.hidden = true;
    };
    const startProgress = (mode, url) => {
      if (!aiProgress || !aiProgressSteps) return;
      const isGh = mode === 'gh';
      const isTap = mode === 'url' && !!parseTapTap(url);
      const steps = isGh
        ? ['读取仓库信息与 README', 'AI 提取名字、介绍与分类', '整理关键词与源码地址']
        : (mode === 'url'
          ? (isTap
            ? ['读取 TapTap 游戏页面', 'AI 提取名字、介绍与分类', '整理关键词与图标候选']
            : ['抓取网页，读标题与描述', 'AI 提取名字、介绍与分类', '整理关键词与封面候选'])
          : (mode === 'as'
            ? ['读取 App Store 应用信息', 'AI 提取名字、介绍与分类', '整理关键词与图标候选']
            : ['AI 识别介绍文字', '提取名字、简介与分类']));
      let host = '';
      if ((mode === 'url' || mode === 'as') && url) { try { host = new URL(url).hostname; } catch { host = ''; } }
      if (isGh) {
        const m = parseGithubRepo(url);
        host = m ? m.owner + '/' + m.repo : '';
      }
      aiProgressTitle.textContent = host ? 'AI 正在读取 ' + host : 'AI 正在识别介绍';
      aiProgressSteps.innerHTML = steps.map(s =>
        '<li><span class="dot" aria-hidden="true"></span><span>' + s + '</span></li>').join('');
      const lis = [...aiProgressSteps.children];
      const mark = i => lis.forEach((li, idx) => {
        li.classList.toggle('is-done', idx < i);
        li.classList.toggle('is-active', idx === i);
      });
      mark(0);
      const step2At = mode === 'url' || mode === 'as' || isGh ? 2500 : Infinity; // 第 1 步完成的估算时间
      const t0 = Date.now();
      let advanced = false;
      aiProgressTime.textContent = '已用 0 秒';
      aiProgressBar.style.width = '3%';
      aiProgress.hidden = false;
      progressTimer = setInterval(() => {
        const ms = Date.now() - t0;
        aiProgressTime.textContent = '已用 ' + Math.floor(ms / 1000) + ' 秒';
        aiProgressBar.style.width = Math.min(90, 3 + ms / 1000 * 4) + '%';
        if (!advanced && ms >= step2At && lis.length > 1) { advanced = true; mark(1); }
      }, 500);
    };
    // 成功收尾：全部打勾 + 进度条拉满，停半秒让用户看见，再收回卡片
    const finishProgress = () => {
      if (!aiProgress || aiProgress.hidden) return;
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
      [...aiProgressSteps.children].forEach(li => { li.classList.remove('is-active'); li.classList.add('is-done'); });
      aiProgressBar.style.width = '100%';
      setTimeout(stopProgress, 650);
    };
    aiFillGo.addEventListener('click', async () => {
      const text = aiFillText.value.trim();
      const url = aiFillUrl.value.trim();
      const gh = aiFillGh.value.trim();
      const as = aiFillAs.value.trim();
      // 「从网址读取」里贴的是 GitHub 仓库链接 → 直接改走仓库通道。
      // 拿 GitHub 的前端渲染页面当普通网页抓，只会抓回一堆导航文字，读不到简介。
      const urlIsGh = aiMode === 'url' && !!parseGithubRepo(url);
      const isGh = aiMode === 'gh' || urlIsGh;
      // App Store 独立页签（2026-11-19）：与网址模式同一接口（服务端 parse-url 分流），只是入口和提示分开
      const isAs = aiMode === 'as';
      const payloadUrl = isGh ? (aiMode === 'gh' ? gh : url) : (isAs ? as : url);
      if (isGh ? !payloadUrl
        : (isAs ? (!as || !parseAppStore(as))
          : (aiMode === 'url' ? !url : text.length < 8))) {
        aiStatus(aiMode === 'gh' ? '先贴 GitHub 仓库链接' : (aiMode === 'url' ? '先填作品网址' : (isAs ? '先贴 apps.apple.com 的应用链接（…/app/…/id数字）' : '至少写 8 个字再识别')), 'err');
        activeInput().focus();
        return;
      }
      aiFillGo.disabled = true;
      const isTapUrl = aiMode === 'url' && !!parseTapTap(url);
      aiStatus(isGh ? '正在读取 GitHub 仓库…' : ((aiMode === 'url' || isAs) ? (isAs ? '正在读取 App Store 应用…' : (isTapUrl ? '正在读取 TapTap 游戏…' : '正在读取网站…')) : '正在识别…'));
      startProgress(isGh ? 'gh' : aiMode, payloadUrl);
      aiFillCover.hidden = true;
      pendingCover = null;
      try {
        const endpoint = isGh ? '/api/work/github-preview' : ((aiMode === 'url' || isAs) ? '/api/work/parse-url' : '/api/work/parse');
        const body = isGh ? { url: payloadUrl } : ((aiMode === 'url' || isAs) ? { url: payloadUrl } : { text });
        const r = await fetch(endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { stopProgress(); aiStatus(d.error || '识别失败，请手动填写', 'err'); return; }
        finishProgress();
        if (isGh) {
          applyGithub(d);
          if (urlIsGh) aiFillStatus.textContent += ' 这个地址是 GitHub 仓库，已按仓库信息回填。';
        } else applyFill(d);
      } catch (e) {
        stopProgress();
        aiStatus((isGh && e && e.message) ? e.message : '网络异常，识别没成功，请手动填写', 'err');
      } finally {
        aiFillGo.disabled = false;
      }
    });
  }

  // ---- 让 AI 替我投稿：一键复制「说明书 + 密钥 + 提示词」，贴给自己的 AI 助手 ----
  // 登录后 GET /api/me/publish-key 会把完整钥匙回给本人（只认会话 Cookie），这里直接带出，
  // 不用作者去别处翻备份；还没生成就就地生成（POST 会作废旧钥匙，按钮语义随查询结果变）。
  const aiFeedBox = $('aiFeedBox');
  const aiFeedToggle = $('aiFeedToggle');
  const aiFeedBody = $('aiFeedBody');
  const aiFeedKey = $('aiFeedKey');
  const aiFeedCopy = $('aiFeedCopy');
  const aiFeedRotate = $('aiFeedRotate');
  const aiFeedStatus = $('aiFeedStatus');
  if (aiFeedBox && aiFeedToggle && aiFeedBody && aiFeedKey && aiFeedCopy && aiFeedRotate && aiFeedStatus) {
    let aiFeedOpened = false;
    const feedStatus = (msg, kind) => {
      aiFeedStatus.textContent = msg || '';
      aiFeedStatus.className = 'ai-fill-status' + (kind ? ' is-' + kind : '');
    };
    const feedText = key => [
      '请打开 https://zm94.com/skill.md 阅读投稿说明书，然后按它的流程替我把我的产品投稿到「造梦橱窗」。',
      '我的投稿密钥（请求头 x-publish-key，或 Authorization: Bearer 均可）：',
      key,
      '资料我不用一次给齐：一段简介、产品主页链接，或者一篇介绍它的文章链接，有哪个给哪个；链接打不开我把正文贴过来。缺什么问我就行，别自己编；提交前把整理好的作品信息发我确认一次再调接口。'
    ].join('\n');
    // 复制话术前先查手机号核验（2026-12-17 站长定）：密钥投稿服务端同样要过 publishGate，
    // 不在这里先拦住，用户把话术丢给 AI、AI 整理完资料才吃到 403 needPhone，白忙一场。
    // 没核验就弹核验窗（海外出口照投稿口径弹「海外投稿确认」），验证通过后由 after 接着复制话术。
    const feedGate = async after => {
      if (!state.user) { openAuth('login'); return false; }
      const ok = await ensurePhoneVerified(after, '让 AI 替我投稿', { works: true });
      // 只有真的弹了手机核验窗才改状态文案；海外确认点了取消不走这句，免得说错原因
      const pm = $('phoneModal');
      if (!ok && pm && pm.style.display === 'flex') feedStatus('投稿前需要先核验手机号，验证通过后会自动把话术复制给你。');
      return ok;
    };
    // 生成/换新共用一条路：auto=true 是首次展开时「没钥匙就直接生成」，auto=false 是手动换钥匙。
    // POST 每次都会作废旧钥匙，所以自动路径只在 GET 明确说「还没有密钥」时走，绝不每次展开都轮换。
    const issueKey = async (auto) => {
      aiFeedRotate.disabled = true;
      try {
        // 核验放在换钥匙确认之前：验证完 after 重进本函数时只弹一次确认框
        if (!(await feedGate(() => issueKey(auto)))) return;
        const hadKey = aiFeedRotate.textContent.indexOf('换一把') !== -1;
        if (!auto && hadKey && !confirm('换新钥匙？之前配置过的 AI 助手会立刻投不了稿，需要用新钥匙重新配一次。')) return;
        const r = await fetch('/api/me/publish-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        });
        if (r.status === 401) { feedStatus('还没登录，登录后才能生成投稿密钥；不想登录可以在下面投稿，走人工审核。', 'err'); openAuth('login'); return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { feedStatus(d.error || (auto ? '自动生成失败，点下面的按钮重试' : '生成失败，稍后再试'), 'err'); return; }
        const key = d.key || '';
        if (!/^pk[0-9a-f]{48}$/i.test(key)) { feedStatus('生成结果不对，请到设置页重试', 'err'); return; }
        aiFeedKey.style.display = '';
        aiFeedKey.value = key;
        let copied = false;
        try { await navigator.clipboard.writeText(feedText(key)); copied = true; } catch { /* 没给剪贴板权限就让用户手动复制 */ }
        aiFeedRotate.textContent = '换一把新的并复制';
        feedStatus((auto ? '密钥已生成' : '新密钥已生成') + (copied ? '，这段话已复制，粘贴给你的 AI 助手就行' : '，请手动复制上面输入框里的密钥'), 'ok');
      } catch { feedStatus('网络异常，点下面的按钮重试', 'err'); }
      finally { aiFeedRotate.disabled = false; }
    };
    aiFeedToggle.addEventListener('click', async () => {
      const open = aiFeedBody.hidden;
      aiFeedBody.hidden = !open;
      aiFeedBox.classList.toggle('is-open', open);
      aiFeedToggle.setAttribute('aria-expanded', String(open));
      if (!open || aiFeedOpened) return;
      aiFeedOpened = true;
      aiFeedRotate.hidden = false;   // HTML 里默认藏着，首次展开先亮出来
      aiFeedRotate.disabled = true;  // 查询/自动生成期间先按住，防止重复生成把刚出的钥匙作废
      // 首次展开查一次：有钥匙直接带出，没有就直接生成；未登录只弹登录，不在这里替游客建号
      try {
        const r = await fetch('/api/me/publish-key', { cache: 'no-store' });
        if (r.status === 401) {
          feedStatus('还没登录：登录后会自动生成投稿密钥；不想登录可以在下面投稿，走人工审核。');
          openAuth('login');
          return;
        }
        const d = await r.json().catch(() => ({}));
        if (d && d.enabled) {
          const key = /^pk[0-9a-f]{48}$/i.test(d.key || '') ? d.key : '';
          if (key) {
            aiFeedKey.value = key;
            feedStatus('已带出你的投稿密钥（' + (d.masked || 'pk…') + '），点「复制」就能用。不放心就换一把。', 'ok');
          } else {
            feedStatus('已有密钥在生效（' + (d.masked || 'pk…') + '）。这里暂时没取到完整密钥，贴在输入框里或换一把新的。');
          }
          aiFeedRotate.textContent = '换一把新的并复制';
          return;
        }
        // 已登录、没密钥：不用再让用户点「生成」，就地生成并复制
        aiFeedRotate.textContent = '点这里生成并复制';
        feedStatus('正在生成你的投稿密钥…');
        await issueKey(true);
      } catch {
        aiFeedRotate.textContent = '点这里生成并复制';
        feedStatus('状态没查到，点下面的按钮生成即可', 'err');
      } finally { aiFeedRotate.disabled = false; }
    });
    aiFeedCopy.addEventListener('click', async () => {
      const key = aiFeedKey.value.trim();
      if (!/^pk[0-9a-f]{48}$/i.test(key)) {
        feedStatus('先登录拿到密钥，或把完整密钥贴进输入框；打码版不能用。', 'err');
        aiFeedKey.focus();
        return;
      }
      // 复制话术前同样先过手机核验：验证成功后重新触发本按钮，走完整流程把话术复制出去
      if (!(await feedGate(() => aiFeedCopy.click()))) return;
      navigator.clipboard && navigator.clipboard.writeText(feedText(key)).then(
        () => feedStatus('已复制！粘贴给你的 AI 助手就行。', 'ok'),
        () => feedStatus('复制失败，浏览器没给剪贴板权限，请手动全选复制', 'err')
      );
    });
    aiFeedRotate.addEventListener('click', () => issueKey(false));
  }

  // 宣传图统一为一个「有序列表」，支持拖拽/箭头调整顺序：
  //   { kind:'old', url }  编辑模式下服务器上已有的图
  //   { kind:'new', file, src }  本次新选/粘贴的图
  let galleryItems = [];
  let originalImages = []; // 编辑模式：服务器上原有的宣传图（用于计算删除项）
  let qrCleared = false;   // 编辑模式：二维码被删除
  let editScheduledIso = '';  // 编辑模式：当前未到点的定时作品上架时刻；空＝不是定时作品（不弹发布时机窗）
  let pasteTarget = 'images'; // 当前粘贴目标：images / qrcode（封面不再单独传，跟随第一张作品图）

  // ---- 「第一张图当首图」----
  // 作品图片列表的第 0 项就是封面：加图 / 拖动排序 / 删图时自动把第一张塞进封面位，
  // 作者单独传过封面（coverAutoSet=false）后就不再联动。
  let coverAutoSet = true;     // 封面是否跟着第一张作品图走
  let coverTakenFrom = null;   // 当前封面取自哪一张作品图（对象引用相等才剔除，防误伤）
  let syncingCover = false;    // 自动塞封面触发的 change 事件不算「手动选封面」

  // 要发给服务端的宣传图列表：封面自动落在第一张图上时把第 0 项剔除，
  // 否则同一张图既是封面又在宣传图里，详情页会重复展示
  function gallerySendItems() {
    if (!coverAutoSet || !galleryItems.length) return galleryItems;
    return coverTakenFrom === galleryItems[0] ? galleryItems.slice(1) : galleryItems;
  }

  // 把封面同步成第一张作品图（加图 / 排序 / 删图后调用）
  function syncCoverFromGallery() {
    if (!coverAutoSet || syncingCover) return;
    const first = galleryItems[0];
    if (!first) { coverTakenFrom = null; return; }
    if (first.kind === 'new') {
      if (form.image.files[0] === first.file) { coverTakenFrom = first; return; }
      syncingCover = true;
      const ok = setFileInput(form.image, first.file);   // 触发 change：表单级监听会跟着存草稿
      syncingCover = false;
      if (ok) coverTakenFrom = first;
      return;
    }
    // 已有图（编辑 / 草稿续填）：封面地址和第一张一致就不用动
    if (!form.image.files.length && coverUrl === first.url) { coverTakenFrom = first; return; }
    if (coverTakenFrom === first) return;   // 已经取回中
    // 服务端图取回来当封面文件，提交时作为新封面传上去
    fetch(first.url).then(r => r.blob()).then(blob => {
      if (!coverAutoSet || galleryItems[0] !== first) return;   // 期间列表又变了就作废
      const f = new File([blob], 'cover.jpg', { type: blob.type || 'image/jpeg' });
      syncingCover = true;
      const ok = setFileInput(form.image, f);
      syncingCover = false;
      if (!ok) return;
      coverTakenFrom = first;
      coverUrl = first.url;
    }).catch(() => {});
  }

  // ---- 服务端草稿（登录用户）----
  // 匿名用户没有账号可挂，仍走浏览器本地草稿（localStorage），换设备就没了。
  // 登录用户的草稿存在服务端、图片一起存：换设备/换浏览器接着填，图不用重挑。
  let draftId = null;      // 正在编辑的草稿 id（null = 还没建）
  let coverUrl = '';       // 服务端已有的封面（草稿续填或刚才保存上来的）
  let qrUrl = '';          // 服务端已有的二维码
  let favUrl = '';         // 服务端已有的作品图标（favicon，选填）
  let favCleared = false;  // 编辑模式：图标被删除（提交时真正删服务器上的那张）
  // 实况图短视频（2026-12-21，选填）：与图标同一套「已有 → 换新 / 删除」口径；
  // 本地无 ffmpeg 不转码，选中的原文件直接进 FormData（格式 / 体积 / 时长只在前端把关）
  let liveUrl = '';        // 服务端已有的实况视频（草稿续填 / 编辑回填）
  let liveCleared = false; // 已有视频被手动删掉（提交 / 存草稿时带 removeLiveVideo=1）
  let livePickUrl = '';    // 本次所选本地视频的预览 objectURL
  let livePickName = '';
  const LIVE_MAX_MB = 15;  // 硬上限（服务端 multer 25MB），文案建议 10MB 内
  const LIVE_EXT_RE = /\.(mp4|webm)$/i;
  const LIVE_MIME_RE = /^video\/(mp4|webm)$/i;

  function liveStatus(msg, kind) {
    const el = $('liveVideoStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-err', kind === 'err');
    el.classList.toggle('is-ok', kind === 'ok');
  }
  function liveStopPreview() {
    const pv = $('liveVideoPreview');
    if (pv) { try { pv.pause(); } catch {} pv.removeAttribute('src'); try { pv.load(); } catch {} }
  }
  function liveShowPreview(src) {
    const box = $('liveVideoPreviewBox'), pv = $('liveVideoPreview');
    if (!box || !pv || !src) return;
    liveStopPreview();
    pv.src = src;
    box.style.display = 'block';
  }
  function liveHidePreview() {
    liveStopPreview();
    if ($('liveVideoPreviewBox')) $('liveVideoPreviewBox').style.display = 'none';
  }
  function liveRevokePick() {
    if (livePickUrl) { try { URL.revokeObjectURL(livePickUrl); } catch {} livePickUrl = ''; }
    livePickName = '';
  }
  // 预览对齐真实状态：优先本次新选的文件，其次服务端已有的，都没有就收起
  function liveSyncPreview() {
    const file = form.liveVideo && form.liveVideo.files[0];
    if (file && livePickUrl) { liveShowPreview(livePickUrl); return; }
    if (liveUrl && !liveCleared) { liveShowPreview(liveUrl); return; }
    liveHidePreview();
  }
  // 换作品 / 清空表单时整个归零
  function liveReset() {
    liveRevokePick();
    if (form.liveVideo) form.liveVideo.value = '';
    liveHidePreview();
    liveUrl = '';
    liveCleared = false;
    liveStatus('');
  }
  let draftTimer = null;   // 输入防抖
  let draftBusy = false;   // 串行化：同一时刻只跑一个保存请求
  let draftAgain = false;  // 保存期间又有改动 → 完事再来一次
  let draftMax = 3;        // 服务端草稿上限（/api/drafts 会回真实值，这里只是兜底）

  // ---- 粘贴上传 ----
  function setPasteTarget(t) {
    pasteTarget = t;
    // 图标区的抓取按钮和预览图也算粘贴目标，不能只认 .upload-dropzone
    document.querySelectorAll('[data-paste]').forEach(el => {
      el.classList.toggle('paste-active', el.dataset.paste === t);
    });
  }

  // 从剪贴板事件里取第一张图片
  function clipboardImage(cd) {
    if (!cd) return null;
    for (const it of [...(cd.items || [])]) {
      if (it.kind === 'file' && it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) return f;
      }
    }
    for (const f of [...(cd.files || [])]) if (f.type && f.type.startsWith('image/')) return f;
    return null;
  }

  // 把 File 塞进 <input type="file">，后续预览/提交逻辑完全复用
  function setFileInput(input, file) {
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (_) { return false; }
  }

  function applyPastedImage(target, file) {
    if (!file) return;
    // 二维码字段隐藏时（网站 / App 等形态）自动落到作品图片列表
    if (target === 'qrcode' && $('qrField').style.display === 'none') target = 'images';
    // 小程序码：塞进 form.qrcode，预览与 qr-guard 体检都由它的 change 处理器接管
    if (target === 'qrcode') {
      if (!setFileInput(form.qrcode, file)) { showToast('这张图没粘进来，请点上传按钮选图', undefined, 'err'); return; }
      showToast('已粘贴小程序码', undefined, 'ok');
      return;
    }
    // 作品图标（favicon）：塞进 form.favicon，预览由它的 change 处理器接管
    if (target === 'favicon') {
      if (!form.favicon || !setFileInput(form.favicon, file)) { showToast('这张图没粘进来，请点上传按钮选图', undefined, 'err'); return; }
      showToast('已粘贴作品图标', undefined, 'ok');
      return;
    }
    if (galleryItems.length >= MAX_GALLERY_ITEMS) { showToast(`作品图片最多 ${MAX_GALLERY_ITEMS} 张`, undefined, 'err'); return; }
    addGalleryFile(file);
    showToast(`已粘贴作品图片 ${galleryItems.length}/${MAX_GALLERY_ITEMS}${galleryItems.length === 1 ? '，已自动设为封面' : ''}`, undefined, 'ok');
  }

  // 按作品形态显示/隐藏 链接 / 二维码 字段，并切换预览比例（支持多选；全部取消时先都收起）
  function applyTypeFields() {
    const types = selectedTypes();
    const rule = types.length ? ruleOfTypes(types) : { link: false, qr: false };
    const nonMini = types.filter(t => t !== '小程序');
    $('linkField').style.display = nonMini.length ? 'block' : 'none';
    $('qrField').style.display = rule.qr ? 'block' : 'none';
    // 小程序直达链接：只勾了小程序形态才露出来（和普通链接框分开，#小程序:// 不能走 http 补全）
    const miniLinkField = $('miniLinkField');
    if (miniLinkField) miniLinkField.style.display = types.includes('小程序') ? 'block' : 'none';
    // 2026-12-08 站长口径：形态只有「网站」一种时，下面的「网站地址」就是作品主页，产品主页字段
    // 纯属重复，不用填也不该露出来（老作品存过 site 也一样，那条「之前存过产品主页」提示不再需要）。
    // 多形态（网站＋小程序 / iOS…）或非 Web 形态仍可能有独立主页，产品主页字段照常显示。
    const webOnly = types.length === 1 && types[0] === 'Web';
    const hasSiteValue = !!String(form.site.value || '').trim();
    $('siteField').style.display = webOnly ? 'none' : 'block';
    const siteNote = $('siteNote');
    if (siteNote) siteNote.style.display = !webOnly && types.includes('Web') && hasSiteValue ? 'block' : 'none';
    renderLinkInputs(types);
    // 移动端形态：宣传图缩略图按手机竖屏比例
    const mobile = isMobileTypes(types);
    $('galleryPreviews').classList.toggle('mobile', mobile);
    scheduleFavAuto(250);   // 形态变了链接框跟着换 → 重判一次作品图标（要不要自动抓 / 露不露手动区）
  }
  applyTypeFieldsFn = applyTypeFields;

  // ---- 作品当前状态（已上线 / 等平台上架审核 / 还在做）----
  // 这个选择决定提交后的去向：live 进主列表；reviewing 进「即将上线」且链接锁住；
  // wip 进「即将上线」收催更，并且不要求链接/二维码。
  function currentStage() {
    const el = form.querySelector('input[name="stage"]:checked');
    return el ? el.value : 'live';
  }
  // 定时发布（2026-12-07）：只有「已经上线」才允许定时。切到预告 / 等审核时隐藏并强制回到立即发布，
  // 免得带着一个定时时间提交却被服务端拒（那两态本来就不进主列表，定时没有意义）。
  function currentPublishMode() {
    const el = form.querySelector('input[name="publishMode"]:checked');
    return el ? el.value : 'now';
  }
  function refreshScheduledBox() {
    const box = $('scheduledAtBox');
    if (!box) return;
    const on = currentPublishMode() === 'scheduled';
    box.style.display = on ? 'block' : 'none';
    const input = $('scheduledAtInput');
    if (input && on && !input.value) {
      // 默认给一个 2 小时后的整点，省得作者手填；min 卡到 5 分钟后
      const d = new Date(Date.now() + 2 * 3600e3);
      d.setMinutes(0, 0, 0);
      input.min = toLocalInput(new Date(Date.now() + 5 * 60e3));
      input.value = toLocalInput(d);
    }
  }
  // Date → datetime-local 需要的「年-月-日T时:分」本地时间串
  function toLocalInput(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function setPublishMode(mode, isoOrLocal) {
    const v = mode === 'scheduled' ? 'scheduled' : 'now';
    const radio = form.querySelector(`input[name="publishMode"][value="${v}"]`);
    if (radio) radio.checked = true;
    const input = $('scheduledAtInput');
    if (input) {
      input.min = toLocalInput(new Date(Date.now() + 5 * 60e3));
      if (isoOrLocal) input.value = isoToLocalInput(isoOrLocal) || String(isoOrLocal).slice(0, 16);
    }
    refreshScheduledBox();
  }
  // ISO → datetime-local 本地串（编辑回填用）；无效返回 ''
  function isoToLocalInput(iso) {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? toLocalInput(new Date(t)) : '';
  }
  function fmtSchedTime(iso) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '指定时间';
    const d = new Date(t);
    const p = n => String(n).padStart(2, '0');
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function applyStageFields() {
    const stage = currentStage();
    const wip = stage === 'wip';
    $('wipFields').style.display = wip ? 'block' : 'none';
    // 2026-12-07：发布时机改由提交后的弹窗统一选，表单这组 radio 只留作隐藏状态存储。
    // 这里不能再按 stage 把它切回 block——默认「已经上线」时就会露出旧版「发布时间」区块。
    if (stage !== 'live') setPublishMode('now');   // 预告 / 等审核不带定时
    // 状态说明统一显示在胶囊下面一行（选项里不再放两行文案，收成一行）
    const hint = $('stageHint');
    if (hint) {
      hint.style.display = 'block';
      hint.textContent = stage === 'live'
        ? '已经上线：现在就能打开体验，进主列表。'
        : wip
          ? '还在做：先发预告，攒一批催更的人；链接和二维码可以留空，介绍里写清做到哪一步（至少 8 个字），每人最多同时挂 2 张预告卡。'
          : '等平台上架审核：商店/平台审核中，链接还打不开；链接照常填，展示时会锁住不给点，通过后点「我上线了」转到正式列表。';
    }
  }
  $('stagePicker').addEventListener('change', applyStageFields);
  {
    const pt = $('publishTimePicker');
    if (pt) pt.addEventListener('change', refreshScheduledBox);
  }
  refreshScheduledBox();
  $('progressRange').addEventListener('input', e => {
    $('progressVal').textContent = e.target.value + '%';
  });
  applyStageFields();

  // 追加一张新图（保持在列表末尾，可在预览里拖动调整位置）
  function addGalleryFile(f) {
    if (!f || !f.type || !f.type.startsWith('image/')) return;
    if (galleryItems.length >= MAX_GALLERY_ITEMS) return;
    galleryItems.push({ kind: 'new', file: f, src: URL.createObjectURL(f) });
    renderGalleryPreviews();
    syncCoverFromGallery();   // 第一张图自动当封面
  }

  // 把第 from 项移动到第 to 项的位置
  function moveGalleryItem(from, to) {
    if (from === to || from < 0 || to < 0 || from >= galleryItems.length || to >= galleryItems.length) return;
    const [it] = galleryItems.splice(from, 1);
    galleryItems.splice(to, 0, it);
    renderGalleryPreviews();
    syncCoverFromGallery();   // 排了谁在第一位，谁就是封面
    scheduleDraftSave(400);
  }

  let dragFrom = -1; // 拖拽起始位置

  // ---- 首图裁剪：把第一张作品图框选成 4:3（列表卡的原生比例）----
  // 全程浏览器本地 canvas 完成，不动服务端。裁完替换列表第 0 项的文件，
  // 之后 syncCoverFromGallery / 草稿保存 / 提交照旧走原链路。
  // 注意：详情页大图是 contain 完整展示，裁剪只影响列表卡——所以只在首图（第 0 项）提供入口。
  const CROP_RATIO = 4 / 3;
  const clampCrop = (v, a, b) => Math.max(a, Math.min(b, v));
  let cropMask = null, cropRef = null, cropTarget = -1;

  function closeCropModal() {
    if (cropMask) { cropMask.hidden = true; cropRef.img.src = ''; }
    cropTarget = -1;
  }

  function ensureCropModal() {
    if (cropRef) return cropRef;
    cropMask = document.createElement('div');
    cropMask.className = 'crop-mask';
    cropMask.hidden = true;
    cropMask.innerHTML =
      '<div class="crop-modal" role="dialog" aria-modal="true" aria-label="裁剪首图">' +
        '<div class="crop-head"><b>裁剪首图为 4:3</b><button type="button" class="crop-close" title="关闭">✕</button></div>' +
        '<div class="crop-stage-wrap"><div class="crop-stage">' +
          '<img class="crop-img" alt="" draggable="false" />' +
          '<div class="crop-box"><span class="crop-tag">4:3</span><i class="crop-handle"></i></div>' +
        '</div></div>' +
        '<div class="crop-foot"><span class="crop-hint">拖动选框换位置，拖右下角圆点调大小</span>' +
          '<div class="crop-btns"><button type="button" class="crop-btn crop-cancel">取消</button>' +
          '<button type="button" class="crop-btn crop-ok">应用裁剪</button></div></div>' +
      '</div>';
    document.body.appendChild(cropMask);
    const img = cropMask.querySelector('.crop-img');
    const stage = cropMask.querySelector('.crop-stage');
    const box = cropMask.querySelector('.crop-box');
    cropRef = { img, stage, box, pos: { x: 0, y: 0, w: 0 }, disp: { w: 0, h: 0 }, nat: { w: 0, h: 0 } };

    const applyBox = () => {
      const r = cropRef;
      r.box.style.left = r.pos.x + 'px';
      r.box.style.top = r.pos.y + 'px';
      r.box.style.width = r.pos.w + 'px';
      r.box.style.height = Math.round(r.pos.w / CROP_RATIO) + 'px';
    };
    const centerBox = () => {
      const r = cropRef;
      r.pos.w = Math.min(r.disp.w, Math.round(r.disp.h * CROP_RATIO));
      r.pos.x = Math.round((r.disp.w - r.pos.w) / 2);
      r.pos.y = Math.round((r.disp.h - r.pos.w / CROP_RATIO) / 2);
      applyBox();
    };
    // centerBox 要在 openCoverCrop 里调用（图片 onload 后才知道显示尺寸），挂到 cropRef 上跨函数用
    cropRef.centerBox = centerBox;

    let mode = null, sx = 0, sy = 0, sp = null;
    const onMove = e => {
      if (!mode) return;
      const r = cropRef;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (mode === 'move') {
        r.pos.x = clampCrop(Math.round(sp.x + dx), 0, r.disp.w - r.pos.w);
        r.pos.y = clampCrop(Math.round(sp.y + dy), 0, r.disp.h - r.pos.w / CROP_RATIO);
      } else {
        const maxW = Math.min(r.disp.w - r.pos.x, (r.disp.h - r.pos.y) * CROP_RATIO);
        r.pos.w = clampCrop(Math.round(sp.w + dx), 48, maxW);
      }
      applyBox();
    };
    const onUp = () => { mode = null; window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
    const startDrag = (e, m) => {
      e.preventDefault(); e.stopPropagation();
      mode = m; sx = e.clientX; sy = e.clientY;
      sp = { ...cropRef.pos };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
    box.addEventListener('pointerdown', e => { if (e.target.closest('.crop-handle')) return; startDrag(e, 'move'); });
    cropMask.querySelector('.crop-handle').addEventListener('pointerdown', e => startDrag(e, 'resize'));
    // 点遮罩空白处关闭（点弹窗内部不关）
    cropMask.addEventListener('pointerdown', e => { if (e.target === cropMask) closeCropModal(); });
    cropMask.querySelector('.crop-close').onclick = closeCropModal;
    cropMask.querySelector('.crop-cancel').onclick = closeCropModal;
    cropMask.querySelector('.crop-ok').onclick = applyCrop;
    return cropRef;
  }

  function openCoverCrop(i) {
    const it = galleryItems[i];
    if (!it) return;
    cropTarget = i;
    const r = ensureCropModal();
    r.img.onload = () => {
      r.nat.w = r.img.naturalWidth; r.nat.h = r.img.naturalHeight;
      const maxW = Math.min(window.innerWidth - 56, 860);
      const maxH = Math.max(240, Math.min(window.innerHeight * 0.52, 560));
      const s = Math.min(maxW / r.nat.w, maxH / r.nat.h, 1);
      r.disp.w = Math.round(r.nat.w * s); r.disp.h = Math.round(r.nat.h * s);
      r.stage.style.width = r.disp.w + 'px';
      r.stage.style.height = r.disp.h + 'px';
      r.centerBox();
    };
    r.img.src = it.kind === 'new' ? it.src : it.url;
    cropMask.hidden = false;
  }

  function applyCrop() {
    const r = cropRef;
    if (!r || !r.img.naturalWidth) return;
    const it = galleryItems[cropTarget];
    if (!it) { closeCropModal(); return; }
    const scale = r.nat.w / r.disp.w;
    const sx0 = Math.round(r.pos.x * scale), sy0 = Math.round(r.pos.y * scale);
    const sw = Math.round(r.pos.w * scale), sh = Math.round(r.pos.w / CROP_RATIO * scale);
    const outW = Math.min(sw, 1600), outH = Math.round(outW / CROP_RATIO);
    const cv = document.createElement('canvas');
    cv.width = outW; cv.height = outH;
    cv.getContext('2d').drawImage(r.img, sx0, sy0, sw, sh, 0, 0, outW, outH);
    const isPng = (it.kind === 'new' ? it.file.type : '') === 'image/png';
    cv.toBlob(blob => {
      if (!blob) { showToast('裁剪失败，请重试', undefined, 'err'); return; }
      const base = ((it.kind === 'new' && it.file.name) || 'cover').replace(/\.[^.]+$/, '');
      const f = new File([blob], `${base}-4x3.${isPng ? 'png' : 'jpg'}`, { type: isPng ? 'image/png' : 'image/jpeg' });
      if (it.kind === 'new') URL.revokeObjectURL(it.src);
      galleryItems[cropTarget] = { kind: 'new', file: f, src: URL.createObjectURL(f) };
      renderGalleryPreviews();
      syncCoverFromGallery();   // 裁好的图重新走一遍封面同步
      scheduleDraftSave(400);
      closeCropModal();
      showToast('首图已裁成 4:3，列表里不再被自动裁切', undefined, 'ok');
    }, isPng ? 'image/png' : 'image/jpeg', 0.92);
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && cropMask && !cropMask.hidden) closeCropModal(); });


  function renderGalleryPreviews() {
    const box = $('galleryPreviews');
    const total = galleryItems.length;
    // 每行最多 5 张；1~4 张时按实际张数平分整行（否则宽屏下右边全空、图被压成一条）；
    // 最少 3 列，免得只放 1 张时铺满整行变成一个巨大的预览
    box.style.setProperty('--gal-cols', Math.min(5, Math.max(3, total)));
    $('galleryText').innerHTML = total
      ? `已选 ${total}/${MAX_GALLERY_ITEMS} 张，点击可继续添加<br /><small>第一张就是封面 · 拖动可换顺序 · 点「裁剪」裁成 4:3</small>`
      : '添加作品图片<br /><small>第一张就是封面，支持多选</small>';
    box.innerHTML = galleryItems.map((it, i) => `
      <div class="gallery-thumb" draggable="true" data-index="${i}" title="${i === 0 ? '首图：这张会作为作品封面，拖动可换' : '拖动可调整顺序'}">
        <img src="${it.kind === 'old' ? it.url : it.src}" alt="" />
        <span class="gallery-order${i === 0 ? ' is-cover' : ''}">${i === 0 ? '首图' : i + 1}</span>
        ${i === 0 ? '<button type="button" class="gallery-crop" data-i="' + i + '" title="把首图裁成 4:3，列表展示更完整">裁剪</button>' : ''}
        <button type="button" class="gallery-move prev" data-move="${i}:-1" title="前移">‹</button>
        <button type="button" class="gallery-move next" data-move="${i}:1" title="后移">›</button>
        <button type="button" class="gallery-remove" data-i="${i}" title="删除这张">✕</button>
      </div>`).join('');

    box.querySelectorAll('.gallery-remove').forEach(btn => {
      btn.onclick = e => {
        e.preventDefault();
        const i = +btn.dataset.i;
        const [it] = galleryItems.splice(i, 1);
        if (it && it.kind === 'new') URL.revokeObjectURL(it.src);
        renderGalleryPreviews();
        syncCoverFromGallery();   // 删掉第一张后，新的第一张顶上来当封面
        scheduleDraftSave(400);
      };
    });
    box.querySelectorAll('.gallery-move').forEach(btn => {
      btn.onclick = e => {
        e.preventDefault();
        const [i, d] = btn.dataset.move.split(':').map(Number);
        moveGalleryItem(i, i + d);
      };
    });
    // 点缩略图放大看大图（排序/删除按钮各自有 onclick，互不影响）
    box.querySelectorAll('.gallery-thumb img').forEach(img => {
      img.onclick = e => { e.preventDefault(); openImgZoom(img.src); };
    });
    // 首图裁剪入口（只有第 0 张有，见 openCoverCrop）
    box.querySelectorAll('.gallery-crop').forEach(btn => {
      btn.onclick = e => { e.preventDefault(); openCoverCrop(+btn.dataset.i); };
    });

    // 拖拽排序（桌面端）
    box.querySelectorAll('.gallery-thumb').forEach(el => {
      el.addEventListener('dragstart', e => {
        dragFrom = +el.dataset.index;
        el.classList.add('dragging');
        try {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(dragFrom)); // Firefox 需要
        } catch (_) {}
      });
      el.addEventListener('dragend', () => {
        el.classList.remove('dragging');
        box.querySelectorAll('.gallery-thumb').forEach(x => x.classList.remove('drag-over'));
      });
      el.addEventListener('dragover', e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (+el.dataset.index !== dragFrom) el.classList.add('drag-over');
      });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', e => {
        e.preventDefault();
        el.classList.remove('drag-over');
        const to = +el.dataset.index;
        if (dragFrom >= 0 && dragFrom !== to) moveGalleryItem(dragFrom, to);
      });
    });
  }

  // ---- 二维码图本地体检 ----
  // 只挡「明显不是码」的情况（空白图 / 整片深色 / 只有一小块内容 / 图太小），
  // 圆形菊花码、标准二维码、拿不准的截图一律放行。判定逻辑在 qr-guard.js，这里只负责画提示。
  let qrCheckSeq = 0;   // 体检序号：期间换图/删图就把旧结果作废（不靠对象引用判断，DataTransfer 赋值后引用不保证相等）
  function hideQrTip() {
    qrCheckSeq++;
    const tip = $('qrGuardTip');
    if (tip) { tip.hidden = true; tip.textContent = ''; }
  }
  function inspectQr(file) {
    hideQrTip();                 // 内部会 ++，等于作废上一次还在跑的体检
    const seq = qrCheckSeq;
    if (!file) return;
    ensureScript('/qr-guard.js', 'QrGuard').then(ok => {
      if (!ok || !window.QrGuard || seq !== qrCheckSeq) return;
      window.QrGuard.inspect(file).then(res => {
        if (seq !== qrCheckSeq) return;   // 结果回来时已经换图 / 删图 / 重置了
        if (!res || res.level !== 'warn') return;
        const tip = $('qrGuardTip');
        if (!tip) return;
        tip.textContent = '⚠ ' + res.reason;
        tip.hidden = false;
      }).catch(() => { /* 体检失败不影响投稿 */ });
    });
  }

  // 删除已上传的二维码，或清空本次选择
  $('qrClear').onclick = e => {
    e.preventDefault();
    form.qrcode.value = '';
    qrUrl = '';
    $('qrPreviewImg').removeAttribute('src');
    $('qrPreviewBox').style.display = 'none';
    hideQrTip();
    qrCleared = true;   // 编辑模式下：提交时真正删除服务器上的二维码
    showToast('已删除二维码', undefined, 'ok');
    scheduleDraftSave(300);
  };

  // 点预览图放大看大图（✕ 删除按钮不在 img 上，不受影响）
  $('qrPreviewImg').onclick = e => {
    e.preventDefault();
    openImgZoom($('qrPreviewImg').getAttribute('src'), '二维码预览');
  };

  // ===== 作品图标（favicon，选填）：2026-12-26 站长改版 =====
  // 站长口径：填好「网站地址 / 产品主页 / App Store 链接」就直接自动抓 icon；抓到了只露预览，抓不到
  // （或压根没有可抓的链接，比如纯小程序）才露出「上传作品图标 + 抓取图标」这块手动区（图 2 那块）。
  // 状态挂在 #faviconField[data-favstate]，显隐由 style.css 按状态切：
  //   idle 整块收起（还没选形态、还在等填链接） / fetching 正在抓 / ok 有图标 / manual 该手动传了
  let favState = 'idle';
  let favManual = false;      // 作者自己上传 / 粘贴 / 删过图标：之后不再自动抓（换作品、续填、编辑回填时复位）
  let favAutoOwned = false;   // 当前图标是自动抓来的：链接换了站能自动换新
  let favAutoKey = '';        // 当前自动抓来的图标对应的来源 key（web:<host> / app:<id>）
  let favTriedKey = '';       // 上次自动抓完（成了/没成）的来源 key：同一个链接不反复重试
  let favAutoTimer = 0;
  let favAutoGen = 0;         // 表单复位一次 +1：在途的自动抓取回来发现代数变了就作废
  let favAutoPending = null;  // 在途的自动抓取 Promise（提交前等它一小会儿，刚贴的链接别白抓）
  let favSettingAuto = false; // 正在把自动抓到的图塞进表单（change 处理器据此不算「作者手动选图」）

  function setFavStatus(msg, kind) {
    const el = $('favFetchStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-err', kind === 'err');
    el.classList.toggle('is-ok', kind === 'ok');
  }
  function hasFavIcon() {
    return !!(form.favicon && form.favicon.files && form.favicon.files[0]) || !!favUrl;
  }
  function setFavState(next) {
    favState = next;
    const field = $('faviconField');
    if (field) field.dataset.favstate = next;
    const box = $('favPreviewBox');
    if (box) box.style.display = next === 'ok' ? 'block' : 'none';
  }
  // 当前可用于抓图标的链接：优先 Web 形态链接，其次任意形态链接，最后产品主页
  function favLinkRaw() {
    const box = $('linkInputs');
    const web = box && box.querySelector('input[data-ltype="Web"]');
    const any = box && box.querySelector('input[data-ltype]');
    return [web && web.value, any && any.value, form.site && form.site.value]
      .map(v => String(v || '').trim()).find(Boolean) || '';
  }
  // 复位自动抓取相关的运行态（换作品 / 续填 / 编辑回填时调；在途请求按代数作废）
  function resetFavAuto() {
    favAutoGen++;
    favAutoPending = null;
    favTriedKey = '';
    favAutoKey = '';
    favAutoOwned = false;
    favManual = false;
    clearTimeout(favAutoTimer);
  }
  // 链接是不是「还没敲完的半截」：边打字边抓时先放过，别对 example. 这种半截地址打请求报错
  function favLooksTyping(raw) {
    const s = String(raw || '').trim();
    if (!s) return false;
    // App Store 链接看 id 有没有敲出来
    if (/^(https?:\/\/)?(www\.)?(apps|itunes)\.apple\.com\//i.test(s)) return !/id\d{6,12}/i.test(s);
    if (/^https?:\/\//i.test(s)) {
      try { return !/\.[a-z]{2,}/i.test(new URL(s).hostname); } catch { return true; }
    }
    return !/^[^\s/]+\.[a-z]{2,}/i.test(s);
  }
  const fetchWithTimeout = (url, ms, options) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    const init = Object.assign({}, options || {}, { signal: ctrl.signal });
    // 不用 Promise.finally：老一点的移动内核也能跑
    return fetch(url, init).then(
      r => { clearTimeout(timer); return r; },
      e => { clearTimeout(timer); throw e; }
    );
  };
  const parseIconSource = raw => {
    const s = String(raw || '').trim();
    if (!s) throw new Error('先填上面的「网站地址」或「产品主页」，再点抓取');
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); }
    catch (_) { throw new Error('链接不对，检查一下再抓'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('只支持 http / https 链接');
    if (!u.hostname || !/^[a-z0-9.-]+$/i.test(u.hostname)) throw new Error('链接里的域名不对，检查一下');
    // apps.apple.com/<国家>/app/<名字>/id数字，以及 itunes.apple.com/<国家>/app/id数字
    const m = String(u.href).match(/^https?:\/\/(?:apps|itunes)\.apple\.com\/([a-z]{2})\/(?:app\/)?(?:[^/]+\/)?id(\d{6,12})(?:[/?#].*)?$/i);
    return m
      ? { kind: 'app', id: m[2], country: m[1].toLowerCase(), label: 'App Store', url: u.href }
      : { kind: 'web', host: u.hostname, label: u.hostname, url: u.href };
  };
  const favKeyOf = src => (src.kind === 'app' ? 'app:' + src.id : 'web:' + String(src.host || '').toLowerCase());
  const appIconUrl = async src => {
    const api = 'https://itunes.apple.com/lookup?id=' + encodeURIComponent(src.id)
      + '&country=' + encodeURIComponent(src.country);
    const r = await fetchWithTimeout(api, 12000, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('App Store 暂时没回应，稍后再试');
    const j = await r.json().catch(() => ({}));
    const app = j && Array.isArray(j.results) && j.results[0];
    if (!app) throw new Error('没查到这个 App，链接对吗？');
    const art = String(app.artworkUrl512 || app.artworkUrl100 || '');
    if (!art) throw new Error('这个 App 没提供图标，请手动上传');
    // Lookup 偶尔只给 100×100，换成 512 的同一张图，别让首页小方块糊掉
    return { url: art.replace(/\/100x100bb\.(jpg|png)$/i, '/512x512bb.$1'), label: app.trackName || src.label };
  };
  const fileFromImageUrl = async url => {
    const r = await fetchWithTimeout(url, 15000);
    if (!r.ok) throw new Error('图标没下载下来（' + r.status + '）');
    const blob = await r.blob();
    if (!blob || !/^image\//.test(blob.type || '')) throw new Error('抓回来的不是图片，请手动上传');
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('图标读不出来，请手动上传'));
        img.src = objectUrl;
      });
      if (img.naturalWidth < 16 || img.naturalHeight < 16) throw new Error('抓到的图标太小，请手动上传');
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
      const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw new Error('图标转换失败，请手动上传');
      return new File([png], 'favicon.png', { type: 'image/png' });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };
  // 抓一张图标（只抓不落表单）：① 先走本站 /api/favicon（服务端代抓官网 icon / App Store 应用图标，带缓存）；
  // ② 接口本身不通或没抓到时回落老的浏览器直连路子（第三方图标服务 / 苹果 Lookup）——只有「这个链接本来
  // 就不该抓图标」（代码仓库等 exclued 422）才直接报错不回落，免得把 GitHub 通用图标当作品图标抓回来。
  async function grabFavIcon(src) {
    let apiSaid = '';
    try {
      const r = await fetchWithTimeout('/api/favicon?url=' + encodeURIComponent(src.url), 16000, { headers: { Accept: 'application/json' } });
      const j = await r.json().catch(() => null);
      if (r.ok && j && j.ok && j.icon) {
        const file = await fileFromImageUrl(j.icon);
        return { file, label: j.label || src.label };
      }
      if (r.status === 422 && j && j.code === 'excluded') {
        const err = new Error(j.error || '这个链接抓不到作品自己的图标，请手动上传');
        err.favExcluded = true;   // 这个链接本来就不该抓图标：不回落第三方，直接把原因报回去
        throw err;
      }
      if (r.status >= 400 && r.status < 500 && j && j.error) apiSaid = j.error;
    } catch (e) {
      if (e && e.favExcluded) throw e;
    }
    try {
      const picked = src.kind === 'app'
        ? await appIconUrl(src)
        : { url: 'https://icon.horse/icon/' + encodeURIComponent(src.host), label: src.label };
      const file = await fileFromImageUrl(picked.url);
      return { file, label: picked.label };
    } catch (e) {
      throw new Error(apiSaid || (e && e.message) || '没抓到图标，请手动上传');
    }
  }
  // 自动抓取的状态机：链接 / 形态一变（防抖后）就按当前状态决定 收起 / 去抓 / 露手动区
  function scheduleFavAuto(delay) {
    if (!$('faviconField') || !form.favicon) return;
    clearTimeout(favAutoTimer);
    favAutoTimer = setTimeout(() => {
      const p = autoGrabFav().catch(() => {});
      favAutoPending = p;
      p.then(() => { if (favAutoPending === p) favAutoPending = null; });
    }, delay == null ? 350 : delay);
  }
  // 提交 / 存草稿前等一下在途的自动抓取（最多等 maxMs）：刚贴完链接就点提交也别漏图标
  async function waitFavAuto(maxMs) {
    const p = favAutoPending;
    if (!p) return;
    await Promise.race([p, new Promise(r => setTimeout(r, maxMs || 2500))]);
  }
  async function autoGrabFav() {
    if (!form.favicon || favManual) return;
    const types = selectedTypes();
    const raw = favLinkRaw();
    const owned = favAutoOwned && hasFavIcon();
    if (!raw) {
      // 没链接可抓：有图标就保持 ok；还没选形态（新投稿）整块收起；有链接框但还没填 → 也先收起等作者填
      // （填好自动抓）；选了形态却压根没有链接框（纯小程序）→ 没得抓，露手动区
      if (hasFavIcon() || owned) { setFavState('ok'); return; }
      const box = $('linkInputs');
      const hasLinkInput = !!(box && box.querySelector('input[data-ltype]'));
      if (types.length && !hasLinkInput) { setFavState('manual'); setFavStatus('', ''); }
      else { setFavState('idle'); setFavStatus('', ''); }
      return;
    }
    if (!owned && hasFavIcon()) { setFavState('ok'); return; }   // 作者自己的 / 服务端已存的图标，不动
    if (!owned && favLooksTyping(raw)) return;                   // 还在敲半截链接：等敲完（失焦 change 会立刻再判）
    let src;
    try { src = parseIconSource(raw); }
    catch (e) {
      if (hasFavIcon()) { setFavState('ok'); return; }
      setFavState('manual'); setFavStatus(e.message, 'err');
      return;
    }
    if (src.kind === 'web' && !owned && favLooksTyping(raw)) return;
    const key = favKeyOf(src);
    if (favTriedKey === key && !owned) return;                    // 这个来源刚试过，结果已经在界面上了
    if (owned && favAutoKey === key && favState === 'ok') return; // 链接没换站，不重复抓
    favTriedKey = key;
    const gen = favAutoGen;
    if (!owned) setFavStatus('正在从 ' + src.label + ' 自动抓取图标…');
    setFavState('fetching');
    const job = grabFavIcon(src);
    try {
      const got = await job;
      if (gen !== favAutoGen) return;                             // 期间换作品 / 复位了：作废
      if (favManual) return;                                      // 期间作者自己选 / 删了图标：别覆盖
      favSettingAuto = true;
      let ok = false;
      try { ok = setFileInput(form.favicon, got.file); } finally { favSettingAuto = false; }
      if (!ok) throw new Error('图标没能填进表单，请手动上传');
      favCleared = false;
      favAutoOwned = true;
      favAutoKey = key;
      setFavState('ok');
      setFavStatus('已自动抓取「' + got.label + '」的图标；不满意可点图标右上角 ✕ 删掉后重传', 'ok');
      scheduleDraftSave(300);
    } catch (e) {
      if (gen !== favAutoGen) return;
      if (hasFavIcon() && favAutoOwned) {
        // 之前自动抓的图标还在：留着旧的，嘴上说一声
        setFavState('ok');
        setFavStatus('新链接没抓到图标，先保留原来的；可点 ✕ 删掉后重传', 'err');
      } else {
        setFavState('manual');
        setFavStatus((e && e.message) || '没抓到图标，请手动上传', 'err');
      }
    }
  }

  // 作品图标：清空 / 点图放大
  if ($('favClear')) $('favClear').onclick = e => {
    e.preventDefault();
    form.favicon.value = '';
    favUrl = '';
    favManual = true;        // 作者主动删了：别马上又自动抓回来
    favAutoOwned = false;
    $('favPreviewImg').removeAttribute('src');
    favCleared = true;       // 编辑模式下：提交时真正删除服务器上的图标
    setFavState('manual');   // 删掉后露出手动区：可点「抓取图标」重抓，或自己上传（也可以就不传）
    setFavStatus('已删除作品图标；可点「抓取图标」重抓，或手动上传', 'ok');
    showToast('已删除作品图标', undefined, 'ok');
    scheduleDraftSave(300);
  };
  if ($('favPreviewImg')) $('favPreviewImg').onclick = e => {
    e.preventDefault();
    const src = $('favPreviewImg').getAttribute('src');
    if (src) openImgZoom(src, '图标预览');
  };

  // 「抓取图标」手动按钮：出错时露手动区并报原因；抓到就直接 ok（结果等同自动抓取）
  const favFetchBtn = $('favFetch');
  if (favFetchBtn && form.favicon) {
    favFetchBtn.addEventListener('click', async () => {
      setPasteTarget('favicon');   // 抓完紧接着按 Ctrl+V 就落到图标区，别被全局重置回图片列表
      let src;
      try { src = parseIconSource(favLinkRaw()); }
      catch (e) { setFavState(hasFavIcon() ? 'ok' : 'manual'); setFavStatus(e.message, 'err'); showToast(e.message, undefined, 'err'); return; }
      favFetchBtn.disabled = true;
      setFavStatus('正在从 ' + src.label + ' 抓取图标…');
      try {
        const got = await grabFavIcon(src);
        favSettingAuto = true;
        let ok = false;
        try { ok = setFileInput(form.favicon, got.file); } finally { favSettingAuto = false; }
        if (!ok) throw new Error('图标没能填进表单，请手动上传');
        favCleared = false;
        favManual = false;
        favAutoOwned = true;
        favAutoKey = favTriedKey = favKeyOf(src);
        setFavState('ok');
        setFavStatus('已抓取「' + got.label + '」的图标；不满意可删掉重抓', 'ok');
        scheduleDraftSave(300);
        showToast('作品图标已抓取', undefined, 'ok');
      } catch (e) {
        const msg = (e && e.message) ? e.message : '没抓到图标，请手动上传';
        setFavState(hasFavIcon() ? 'ok' : 'manual');
        setFavStatus(msg, 'err');
        showToast(msg, undefined, 'err');
      } finally {
        favFetchBtn.disabled = false;
      }
    });
  }
  // 链接一改就重新评估自动抓取：打字防抖 600ms，失焦 / 粘贴触发的 change 立即
  {
    const onFavLinkEdit = e => {
      if (!e.target || !e.target.matches || !e.target.matches('input[data-ltype], input[name="site"]')) return;
      scheduleFavAuto(e.type === 'change' ? 0 : 600);
    };
    const linkBox = $('linkInputs');
    if (linkBox) { linkBox.addEventListener('input', onFavLinkEdit); linkBox.addEventListener('change', onFavLinkEdit); }
    if (form.site) { form.site.addEventListener('input', onFavLinkEdit); form.site.addEventListener('change', onFavLinkEdit); }
  }

  // 投稿承诺两套文案：新投稿完整承诺（服务端记 agreeAt），编辑轻量重申（服务端记 agreeAtEdited）。
  // 2026-12-23：规范速查就地折叠 + 核验提示前置，减少 /publish → /rules 跳出和填完才被核验打断。
  // 承诺里的《作品规范》只就地展开速查，不改变 agreeAt 勾选留痕；速查内保留完整规范的新标签入口。
  const RULES_PEEK_HTML = '<div class="rules-peek" id="rulesPeek">'
    + '<button type="button" class="rules-peek-toggle" id="rulesPeekToggle" aria-expanded="false" aria-controls="rulesPeekBody">投稿前 30 秒自查 <span>展开常见规范</span></button>'
    + '<div class="rules-peek-body" id="rulesPeekBody" hidden>'
    + '<ul>'
    + '<li><b>只传本人创作</b>，或已获作者授权代发并在简介写明原作者；同一款产品只投一件。</li>'
    + '<li><b>截图只截公开内容</b>，不截付费、会员专享或需登录界面；1–2 张讲清就够，最多 9 张。</li>'
    + '<li><b>入口只放</b>产品主页、仓库链接和小程序码；<b>不放</b>个人微信、公众号、收款码、外链下载码。</li>'
    + '<li>作品必须署名，不能用「匿名」；代理 IP、翻墙类工具不收录。</li>'
    + '</ul>'
    + '<a href="/rules" target="_blank" rel="noopener">看完整《作品规范》 →</a>'
    + '</div></div>';
  const AGREE_RULES_LINK = '<button type="button" class="rules-inline-btn" data-rules-peek>《作品规范》</button>';
  const AGREE_LABEL_NEW = '我已阅读并同意 ' + AGREE_RULES_LINK + '，不放置个人微信、公众号、收款码、外链下载码等违规入口；确认这是本人创作或已获作者授权代发，截图与文字不侵犯他人著作权；同一款产品请只投一件作品，功能更新请编辑原作品';
  const AGREE_LABEL_EDIT = '继续遵守 ' + AGREE_RULES_LINK + '，本次修改后的内容由我负责';
  function setupPublishAssist() {
    const box = document.querySelector('.agree-box');
    if (!box || box.dataset.assistReady) return;
    box.dataset.assistReady = '1';
    const tip = document.createElement('div');
    tip.className = 'pub-verify-tip';
    tip.id = 'pubVerifyTip';
    tip.hidden = true;
    // 2026-12-23 站长反馈「没验证手机提示不明显」：原来埋在承诺勾选上方的浅灰小条太不显眼，
    // 挪到主栏最顶部（进度条之前）做醒目的琥珀色提示卡；弹窗态没有 .upload-main 时退回承诺区。
    const tipHost = box.closest('.upload-main') || document.querySelector('#uploadModal .upload-main');
    if (tipHost) tipHost.insertBefore(tip, tipHost.firstElementChild);
    else box.insertBefore(tip, box.firstElementChild);
    const peekWrap = document.createElement('div');
    peekWrap.innerHTML = RULES_PEEK_HTML;
    const peek = peekWrap.firstElementChild;
    box.appendChild(peek);
    const toggle = peek.querySelector('#rulesPeekToggle');
    const body = peek.querySelector('#rulesPeekBody');
    const setPeek = open => {
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      const hint = toggle.querySelector('span');
      if (hint) hint.textContent = open ? '收起' : '展开常见规范';
      peek.classList.toggle('open', open);
    };
    toggle.onclick = () => setPeek(body.hidden);
    box.addEventListener('click', e => {
      const btn = e.target.closest && e.target.closest('[data-rules-peek]');
      if (!btn || !box.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      setPeek(body.hidden);
      peek.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    window.refreshPubVerifyTip = async () => {
      const el = $('pubVerifyTip');
      if (!el) return;
      const setNeed = v => {
        if (pubNeedVerify === v) return;
        pubNeedVerify = v;
        document.body.classList.toggle('pub-need-verify', v);
        try { refreshPubProgress(); } catch { /* 进度条还没初始化 */ }
      };
      if (!document.body.classList.contains('publish-page-mode') || !state.user) { el.hidden = true; setNeed(false); return; }
      let st;
      try { st = await smsStatus(true); }
      catch { el.hidden = true; setNeed(false); return; }
      const need = st.needPhone !== undefined ? st.needPhone : st.needPhoneOnPublish;
      const overseasSkip = !!(st.overseas && st.worksNeedPhone === false);
      if (!need || st.bound || overseasSkip) { el.hidden = true; setNeed(false); return; }
      el.hidden = false;
      setNeed(true);
      el.innerHTML = '<span class="pvt-ico" aria-hidden="true">!</span>'
        + '<span class="pvt-main"><b class="pvt-title">发布前还需完成手机号核验</b>'
        + '<span class="pvt-text">按法规要求，发布作品前需核验一次手机号（仅用于身份核验、加密保存，验证一次永久有效）。可以现在先验证，填表不会中断。</span></span>'
        + '<button type="button" class="pvt-btn">立即核验手机号</button>';
      const btn = el.querySelector('.pvt-btn');
      if (btn) btn.onclick = () => openPhoneVerifyStandalone();
    };
  }
  function setAgreeMode(mode) {
    setupPublishAssist();
    const label = document.querySelector('label[for="agreeRules"]');
    if (label) label.innerHTML = mode === 'edit' ? AGREE_LABEL_EDIT : AGREE_LABEL_NEW;
    // 新投稿必须手动勾选（agreeAt 是合规凭据，预勾选会废掉证据效力）；编辑默认勾上，作者可自行取消
    $('agreeRules').checked = mode === 'edit';
    // 站长不显示承诺框：改自己的作品没有「向平台承诺」的对手方，代改别人的作品服务端本来就不记 agreeAtEdited。
    // 隐藏只是视觉处理，checkbox 仍保持勾选，提交校验和服务端 agreeAtEdited 照常走，不动合规链路。
    // 新投稿（mode='new'）永远显示：agreeAt 是合规凭据，站长投稿也要留。
    const agreeBox = document.querySelector('.agree-box');
    if (agreeBox) agreeBox.style.display = (mode === 'edit' && state.user && state.user.isSiteOwner) ? 'none' : '';
    // 更新说明只有编辑态才有：新建投稿时不给这一栏，免得作者以为投稿也要写 changelog
    const unBox = $('updateNoteBox');
    if (unBox) unBox.style.display = mode === 'edit' ? 'block' : 'none';
  }

  function resetUploadForm() {
    setAgreeMode('new');
    editId = null;
    editOrigPrompt = '';
    repoBaseline = '';
    // 草稿状态整体归零：换弹窗内容时不能把上一份草稿的图和 id 带过去
    draftId = null;
    syncDraftDiscardBtn();   // 没有草稿就别显示「删除这份草稿」
    coverUrl = '';
    qrUrl = '';
    clearTimeout(draftTimer);
    draftAgain = false;
    $('modalTitle').textContent = '提交作品';
    // 2026-12-11 站长要求：新投稿表单顶部不再展示作者署名，避免一进来就在最显眼处顶着昵称。
    // 编辑态由 openUploadEdit 单独写入「修改后立即生效」提示，不受这里影响。
    $('formHint').textContent = '';
    $('formHint').style.display = 'none';
    // 换回新投稿 / 别人的作品：把站长编辑专用的暗号条收起来，别残留上一件的明文
    const accbReset = $('adminClaimCodeBar');
    if (accbReset) accbReset.style.display = 'none';
    $('authorField').style.display = state.user ? 'none' : 'block';
    form.reset();
    // 英文版折叠块一起归零（2026-12-03 /en）：form.reset 只清值，展开态要手动收起
    resetEnFields();
    // 按形态的链接框是 JS 动态渲染的，form.reset() 管不到；先塞空值，
    // 让随后 setSelectedTypes/restoreDraft 的渲染不会把上一份投稿的链接带进新表单
    pendingLinkValues = {};
    // 回填长标题时临时放宽过 maxlength（见 fillWorkTitle），新投稿前恢复建议上限
    if (form.wname) form.wname.maxLength = 20;
    if (form.wtag) form.wtag.maxLength = 20;
    updatePaidModelField(); // form.reset 会还原 radio 默认值，收费形式区一并收起
    newCatInput.style.display = 'none';
    newCatInput.value = '';
    const nti = $('newTypeInput');
    if (nti) { nti.style.display = 'none'; nti.value = ''; }
    setCats([]);
    setKeywords([]);      // 关键词跟着清空，并恢复「可以自动生成」的状态
    kwTouched = false;
    kwSig = '';
    if (kwInput) kwInput.value = '';
    $('qrPreviewBox').style.display = 'none';
    // 作品图标（选填）也归零：预览收起、状态复位，别把上一件的图标带进新投稿
    if ($('favPreviewBox')) { $('favPreviewImg').removeAttribute('src'); $('favPreviewBox').style.display = 'none'; }
    favUrl = '';
    favCleared = false;
    resetFavAuto();
    setFavState('idle');
    setFavStatus('', '');   // 清掉上一件留下的抓取状态文案（含 is-err/is-ok 类）
    liveReset();   // 实况视频（选填）同样归零：预览、状态、已存地址全清
    hideQrTip();   // 换作品/清空表单时把上一张码的体检结论一起收掉
    $('submitBtn').textContent = '提交';
    galleryItems.forEach(it => { if (it.kind === 'new') URL.revokeObjectURL(it.src); });
    galleryItems = [];
    originalImages = [];
    qrCleared = false;
    coverAutoSet = true;      // 封面重新跟着第一张作品图走
    coverTakenFrom = null;
    renderGalleryPreviews();
    // 状态回到默认「已上线」，预告字段一并收起
    const liveRadio = form.querySelector('input[name="stage"][value="live"]');
    if (liveRadio) liveRadio.checked = true;
    $('progressRange').value = 40;
    $('progressVal').textContent = '40%';
    $('etaInput').value = '';
    editScheduledIso = '';        // 新建态：不是定时作品
    setPublishMode('now');   // 定时发布回到默认「立即」
    applyStageFields();
    // 2026-11-18 起新表单不预选任何形态（原来是 ['Web']）：作者自己勾，极速填写再按识别结果回填
    setSelectedTypes([]);
    setPasteTarget('images');
    // 「一眼看懂」回到收起态，计数归零（form.reset 已经清空 value，但计数是 JS 画的）
    qlUI.setOpen(false);
    qlUI.paint();
    posUI.reset();   // 定位句那行提示也归位：别让「已填入」留在空白的新投稿表单里
  }
  resetUploadForm = resetUploadForm; // 暴露给外部（afterAuth 用）
  restoreUploadDraft = restoreDraft;
  clearUploadDraft = clearDraft;
  saveUploadDraft = saveDraft;

  // 角标校准：草稿只在登录用户这边存在（匿名走 localStorage，没有「份数」概念）。
  // 增删草稿、登录/退出、打开投稿表单之后都调一次，宁可多一个轻量 GET 也不让数字骗人。
  refreshDraftHint = async function () {
    if (!state.user) { draftHint = 0; paintDraftHint(); return; }
    try {
      const data = await (await fetch('/api/drafts', { cache: 'no-store' })).json();
      draftHint = ((data && data.items) || []).length;
      paintDraftHint();
    } catch { /* 拿不到就保持现状，别为了个角标打扰用户 */ }
  };

  // 「删除这份草稿」按钮：只有正在续填、或已经自动存出草稿（draftId 有值）时才出现。
  // 选择层里的 ✕ 只在 2 份以上才看得到，单份草稿以前根本没有删除出口。
  function syncDraftDiscardBtn() {
    const btn = $('draftDiscard');
    if (btn) btn.style.display = (state.user && draftId) ? '' : 'none';
    syncDraftBar();
  }

  // 表单顶部草稿条：有草稿在手上就告诉用户在续填哪一份，并给「再开一份」的出口。
  // 只有 1 份草稿时 openUpload 会直接续填、不弹选择层，没有这条就变成「想开第二件只能覆盖旧草稿」。
  function syncDraftBar() {
    const bar = $('draftBar');
    if (!bar) return;
    if (!state.user || !draftId) { bar.style.display = 'none'; return; }
    const t = workTitleVal();
    const txt = $('draftBarTxt');
    if (txt) {
      txt.innerHTML = `正在续填草稿${t ? `「<b>${escapeHtml(t.slice(0, 30))}</b>」` : ''}，改动自动保存`;
    }
    const nb = $('draftNewBtn');
    if (nb) {
      const full = draftHint >= draftMax;
      nb.disabled = full;
      nb.textContent = full ? `已存满 ${draftMax} 份` : '再开一份';
    }
    bar.style.display = '';
  }

  // ---- 关闭保护 + 草稿 ----
  // 分两条路：登录用户存服务端（最多 3 份、跨设备、连图片一起存），
  // 匿名用户没有账号可挂，只能存浏览器本地 localStorage（换设备就没了）。
  const DRAFT_KEY = 'upload_draft';
  // 「一眼看懂」五件套：读出来 / 填回去。草稿、编辑回填、提交前都走这一份口径，
  // 免得三处各写一遍字段名，漏一个就白填。
  const QL_FIELDS = ['positioning', 'problem', 'audience', 'steps', 'diff'];
  function quickLookValues() {
    const out = {};
    QL_FIELDS.forEach(k => { out[k] = form[k] ? String(form[k].value || '') : ''; });
    return out;
  }
  function setQuickLookValues(src) {
    if (!src) return false;
    let any = false;
    QL_FIELDS.forEach(k => {
      const el = form[k];
      if (!el) return;
      let v = src[k];
      if (k === 'steps' && Array.isArray(v)) v = v.join('\n');   // 服务端存数组，表单里是一行一步
      el.value = v == null ? '' : String(v);
      if (el.value.trim()) any = true;
    });
    qlUI.setOpen(any);   // 有内容就展开，别让编辑老作品的人以为字段丢了
    qlUI.paint();
    return any;
  }
  let localDraftTimer = null;
  function uploadDirty() {
    if (['wname', 'wtag', 'link', 'miniLink', 'prompt', 'positioning', 'problem', 'audience', 'steps', 'diff']
      .some(k => form[k] && form[k].value.trim())) return true;
    if (form.image.files.length || (form.qrcode && form.qrcode.files.length)) return true;
    if (form.liveVideo && form.liveVideo.files.length) return true;   // 只选了实况视频也算在填（2026-12-21）
    if (coverUrl || qrUrl) return true;
    if (galleryItems.length) return true;
    return false;
  }
  // ===== 本地草稿（匿名）=====
  function saveDraft() {
    if (editId || state.user) return; // 编辑模式 / 登录用户都不写本地草稿
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        types: selectedTypes(), title: workTitleVal(),
        // 名字 / 一句话介绍分开存一份：续填时两框各归各位（title 只用来判断"有没有填过东西"）
        titleName: (form.wname ? form.wname.value.trim() : ''),
        titleTag: (form.wtag ? form.wtag.value.trim() : ''),
        newType: $('newTypeInput').style.display !== 'none' ? $('newTypeInput').value.trim() : '',
        cats: selectedCats(), customCat: newCatInput.style.display !== 'none' ? newCatInput.value.trim() : '',
        keywords: kwList,
        openSource: (form.querySelector('input[name="openSource"]:checked') || {}).value || '',
        repo: form.repo.value,
        paid: (form.querySelector('input[name="paid"]:checked') || {}).value || '',
        paidModel: paidChoice().paidModel,
        lampPrice: form.lampPrice ? form.lampPrice.value : '',
        prompt: form.prompt.value, site: form.site.value, links: collectLinkValues(form),
        miniLink: form.miniLink ? form.miniLink.value.trim() : '', t: Date.now(),
        // 「一眼看懂」五件套：匿名草稿存本地，续填时不能白填一遍
        quick: quickLookValues()
      }));
    } catch {}
  }
  function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch {} }
  function restoreDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!d) return false;
      const hasLink = (d.links && Object.keys(d.links).length) || (d.link || '').trim();
      if (!['title', 'prompt'].some(k => (d[k] || '').trim()) && !hasLink) return false;
      if (Array.isArray(d.types) && d.types.length) setSelectedTypes(d.types);
      else if (d.type) setSelectedTypes([d.type]);
      fillWorkTitle(d);
      setCats(Array.isArray(d.cats) && d.cats.length ? d.cats : (d.category ? [d.category] : []));
      setKeywords(Array.isArray(d.keywords) ? d.keywords : []);
      if (d.customCat) { newCatInput.style.display = 'block'; newCatInput.value = d.customCat; }
      else { newCatInput.style.display = 'none'; newCatInput.value = ''; }
      // 「＋ 新形态」起名输入框：草稿里存了名字就恢复显示
      {
        const nti = $('newTypeInput');
        if (nti && d.newType) { nti.style.display = 'block'; nti.value = d.newType; }
        else if (nti) { nti.style.display = 'none'; nti.value = ''; }
      }
      form.prompt.value = d.prompt || '';
      fillEnFields(d);   // 草稿里的英文版内容一并恢复（老草稿没有这些字段，全空保持收起）
      form.site.value = d.site || '';
      if (form.miniLink) form.miniLink.value = d.miniLink || '';
      setQuickLookValues(d.quick);   // 老草稿没有 quick 字段，传 undefined 就是全部清零
      // 兼容旧草稿的单 link 字段：填进当前主形态的输入框
      if (d.links && Object.keys(d.links).length) pendingLinkValues = d.links;
      else if (d.link && d.link.trim()) {
        const t = ((d.types || []).filter(x => x !== '小程序')[0]) || 'Web';
        pendingLinkValues = { [t]: d.link.trim() };
      }
      pendingLinkValues = pendingLinkValues || null;
      const osDraft = form.querySelector(`input[name="openSource"][value="${d.openSource || ''}"]`);
      if (osDraft) osDraft.checked = true;
      const paidDraft = form.querySelector(`input[name="paid"][value="${d.paid || ''}"]`);
      if (paidDraft) paidDraft.checked = true;
      if (form.lampPrice && d.lampPrice) form.lampPrice.value = d.lampPrice;
      setPaidRadios(d.paid === '1' || d.paid === true, d.paidModel);
      updatePaidModelField();
      form.repo.value = d.repo || '';
      applyTypeFields();
      updateRepoFieldFn();
      return true;
    } catch { return false; }
  }

  // ===== 服务端草稿（登录用户）=====
  // 表单变化先防抖 1.2s 再存；选图/删图/关弹窗则立刻存。
  // 每次保存成功后把「本地新选的图」换成服务端地址，避免同一张图被反复上传。
  function scheduleDraftSave(delay) {
    if (editId || !state.user) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { syncDraft(); }, delay || 1200);
  }
  async function syncDraft() {
    if (!state.user || editId) return true;   // 这两种情况都不用服务端草稿
    // 只删了一张码（其他什么都没填）也要存一次：不然草稿里那张码永远删不掉
    if (!uploadDirty() && !(qrCleared && draftId)) return true;
    if (draftBusy) { draftAgain = true; return true; }   // 串行：跑完再补一次
    draftBusy = true;
    try {
      const fd = new FormData();
      if (draftId) fd.set('draftId', draftId);
      fd.set('title', workTitleVal());
      // 拆分一起存：续填时「作品名字 / 一句话介绍」两框还原，不用再猜标题从哪儿断
      if (form.wname) fd.set('wname', form.wname.value);
      if (form.wtag) fd.set('wtag', form.wtag.value);
      fd.set('prompt', form.prompt.value);
      // 英文版内容（2026-12-03 /en）：勾了「提供英文版」才随表单提交；没勾就不带键，
      // 服务端按「没填存空串」处理，行为与老表单完全一致。草稿保存也走这段，一起带上。
      if (form.enToggle && form.enToggle.checked) {
        if (form.titleEn) fd.set('titleEn', form.titleEn.value);
        if (form.summaryEn) fd.set('summaryEn', form.summaryEn.value);
        if (form.introEn) fd.set('introEn', form.introEn.value);
      }
      // 2026-12-25：纯 Web 作品没有独立的产品主页字段；提交空串，顺带清掉 12-08 前留下的旧 site。
      // 多形态作品仍保留该字段，切回多形态时编辑页可继续使用原值。
      const submitTypes = selectedTypes();
      const submitWebOnly = submitTypes.length === 1 && submitTypes[0] === 'Web';
      fd.set('site', submitWebOnly ? '' : form.site.value);
      // 小程序直达链接：#小程序:// 原样存，草稿续填不丢
      if (form.miniLink) fd.set('miniLink', form.miniLink.value.trim());
      // 「一眼看懂」五件套：steps 按原样传（一行一步），服务端统一拆成数组存
      const ql = quickLookValues();
      fd.set('positioning', ql.positioning);
      fd.set('problem', ql.problem);
      fd.set('audience', ql.audience);
      fd.set('diff', ql.diff);
      fd.set('steps', ql.steps);
      fd.set('repo', form.repo.value);
      fd.set('types', JSON.stringify(selectedTypes()));
      fd.set('categories', JSON.stringify(selectedCats()));
      fd.set('keywords', JSON.stringify(kwList));   // 草稿也存关键词，续填不用重配
      fd.set('links', JSON.stringify(collectLinkValues(form)));
      const osEl = form.querySelector('input[name="openSource"]:checked');
      fd.set('openSource', osEl ? osEl.value : '');
      const paidPick = paidChoice();
      fd.set('paid', paidPick.paid);
      fd.set('paidModel', paidPick.paidModel);
      fd.set('lampPrice', paidPick.paidModel === 'lamp' && form.lampPrice ? form.lampPrice.value : '');
      const stEl = form.querySelector('input[name="stage"]:checked');
      fd.set('stage', stEl ? stEl.value : 'live');
      fd.set('progress', $('progressRange').value);
      fd.set('eta', $('etaInput').value || '');

      // 宣传图：已有图（含之前存上来的）走 keepExisting，新选的按顺序追加。
      // 封面自动取自第一张图时，第 0 项不进宣传图（它单独走封面字段）
      const sendItems = gallerySendItems();
      const newFiles = sendItems.filter(it => it.kind === 'new');
      const keptUrls = sendItems.filter(it => it.kind === 'old').map(it => it.url);
      const removedImages = originalImages.filter(u => !keptUrls.includes(u));
      if (newFiles.length || removedImages.length) {
        fd.set('keepExisting', '1');
        if (removedImages.length) fd.set('removedImages', JSON.stringify(removedImages));
        let n = -1;
        fd.set('imageOrder', JSON.stringify(sendItems.map(it => it.kind === 'old' ? it.url : `__new__${++n}`)));
        for (let i = 0; i < newFiles.length; i++) {
          const g = await resizeImage(newFiles[i].file, 1600, 0.82);
          fd.append('images', g || newFiles[i].file, `gallery-${i}.jpg`);
        }
      }
      const coverFile = form.image.files[0];
      if (coverFile && coverFile.type && coverFile.type.startsWith('image/')) {
        const main = await resizeImage(coverFile, 1600, 0.85);
        const thumb = await resizeImage(coverFile, 960, 0.82);
        // 压缩失败就用原图，别让草稿丢封面
        fd.set('image', main || coverFile, 'cover.jpg');
        fd.set('thumb', thumb || main || coverFile, 'thumb.jpg');
      }
      const qrFile = form.qrcode.files[0];
      if (qrFile && qrFile.type && qrFile.type.startsWith('image/')) fd.set('qrcode', qrFile, 'qr.jpg');
      // 删掉的码也要告诉服务端：草稿里存的是上一次自动上传的那张图，不显式删就一直留着，
      // 下一次自动存草稿服务端还会把旧地址回传回来 —— 用户看到的就是「码删不掉」。
      else if (qrCleared && draftId) fd.set('removeQrcode', '1');
      // 作品图标（选填）：选了就随草稿上传，删了就告诉服务端清掉，同一套口径
      await waitFavAuto(1200);   // 自动抓取在途时多等一小会儿，别让草稿把刚抓到的图标漏了
      const favFile = form.favicon && form.favicon.files[0];
      if (favFile && favFile.type && favFile.type.startsWith('image/')) {
        const fav = await resizeImage(favFile, 256, 0.92, 'image/png');   // 图标留透明底，统一出 PNG
        fd.set('favicon', fav || favFile, fav ? 'favicon.png' : (favFile.name || 'favicon.png'));
      } else if (favCleared && draftId) fd.set('removeFavicon', '1');
      // 实况图视频（选填）：新选的随草稿上传；没选就不带文件；明确删过才通知服务端清掉
      const liveFile = form.liveVideo && form.liveVideo.files[0];
      if (liveFile) fd.set('liveVideo', liveFile, liveFile.name || 'live.mp4');
      else if (liveCleared && draftId) fd.set('removeLiveVideo', '1');

      const res = await fetch('/api/drafts', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // 存不上不该打断投稿：超上限要说清楚，其余静默（控制台留痕）
        if (data.code === 'draft-full') showToast(data.error, 4200, 'err');
        else console.warn('[draft]', data.error || res.status);
        return false;
      }
      if (data.draft && data.draft.id) {
        const isNewDraft = !draftId;
        draftId = data.draft.id;
        syncDraftDiscardBtn();   // 自动存出草稿了 → 允许在表单里直接删掉它
        if (isNewDraft) refreshDraftHint();   // 第一份草稿刚建上：角标该亮起来了
      }
      // 回写图片地址：本地 File 已经变成服务端图，下次保存不用再传一遍
      if (data.image) {
        coverUrl = data.image;
        form.image.value = '';
      }
      if (data.qrcode !== undefined) {
        // 以「这次在表单里删掉了」为准：草稿回包里可能还带着刚上传的旧码，
        // 直接照抄会把 ✕ 删掉的预览图又画回来（看着就像删不掉）
        qrUrl = qrCleared ? '' : (data.qrcode || '');
        if (qrUrl) {
          form.qrcode.value = '';
          $('qrPreviewImg').src = qrUrl;
          $('qrPreviewBox').style.display = 'block';
        } else if (qrCleared) {
          $('qrPreviewImg').removeAttribute('src');
          $('qrPreviewBox').style.display = 'none';
        }
      }
      // 图标回写：本地 File 已变成服务端图，下次保存不用再传；被删掉的就保持空
      if (data.favicon !== undefined && $('favPreviewBox')) {
        favUrl = favCleared ? '' : (data.favicon || '');
        if (favUrl) {
          form.favicon.value = '';
          $('favPreviewImg').src = favUrl;
          $('favPreviewBox').style.display = 'block';
        } else if (favCleared) {
          $('favPreviewImg').removeAttribute('src');
          $('favPreviewBox').style.display = 'none';
        }
        // 2026-12-26：服务端已有图标 → 预览态；清掉的就保持手动区（别把状态留在 fetching）
        if (favUrl) setFavState('ok');
        else if (favState !== 'manual' && favState !== 'idle') setFavState(hasFavIcon() ? 'ok' : 'manual');
      }
      // 实况视频回写：本地 File 已变成服务端文件，清掉 input 免得下次重复上传；删掉的保持空
      if (data.liveVideo !== undefined) {
        if (data.liveVideo && !liveCleared) {
          liveUrl = data.liveVideo;
          liveRevokePick();
          if (form.liveVideo) form.liveVideo.value = '';
          liveShowPreview(liveUrl);
        } else if (liveCleared) {
          liveUrl = '';
          liveHidePreview();
        }
      }
      if ((data.image || Array.isArray(data.images)) && galleryItems.some(it => it.kind === 'new')) {
        galleryItems.forEach(it => { if (it.kind === 'new') URL.revokeObjectURL(it.src); });
        const rest = Array.isArray(data.images) ? data.images : [];
        originalImages = rest.slice();
        // 封面跟着第一张图走时，把服务端封面拼回列表第 0 位（界面上它仍是「首图」）
        galleryItems = (data.image && coverAutoSet)
          ? [{ kind: 'old', url: data.image }].concat(rest.map(u => ({ kind: 'old', url: u })))
          : rest.map(u => ({ kind: 'old', url: u }));
        if (data.image && coverAutoSet) coverTakenFrom = galleryItems[0];
        renderGalleryPreviews();
      }
      return true;
    } catch (e) {
      console.warn('[draft]', e.message);
      return false;
    } finally {
      draftBusy = false;
      if (draftAgain) { draftAgain = false; scheduleDraftSave(600); }
    }
  }
  // 把服务端草稿填回表单（图片直接指向服务端地址，不用重选）
  function applyDraft(d) {
    if (!d) return false;
    draftId = d.id;
    syncDraftDiscardBtn();   // 正在续填这份草稿 → 「删除这份草稿」可以出场了
    if (Array.isArray(d.types) && d.types.length) setSelectedTypes(d.types);
    fillWorkTitle(d);
    form.prompt.value = d.prompt || '';
    fillEnFields(d);   // 草稿里的英文版内容一并恢复（老草稿没有这些字段，全空保持收起）
    form.site.value = d.site || '';
    setQuickLookValues(d);   // 服务端草稿把五件套存在草稿对象自己身上（applyContentFields）
    pendingLinkValues = (d.links && Object.keys(d.links).length) ? d.links
      : (d.link ? { [((d.types || []).filter(x => x !== '小程序')[0]) || 'Web']: d.link } : null);
    setCats(Array.isArray(d.categories) ? d.categories : []);
    // 草稿里存过关键词就照原样恢复，并标成「作者已定稿」，别让自动生成再覆盖一遍
    setKeywords(Array.isArray(d.keywords) ? d.keywords : []);
    kwTouched = kwList.length > 0;
    const osv = d.openSource === true ? '1' : d.openSource === false ? '0' : '';
    const osi = form.querySelector(`input[name="openSource"][value="${osv}"]`);
    if (osi) osi.checked = true;
    setPaidRadios(!!d.paid, d.paidModel);
    if (form.lampPrice && d.lampPrice) form.lampPrice.value = d.lampPrice;
    updatePaidModelField();
    form.repo.value = d.repo || '';
    updateRepoFieldFn();
    const stv = form.querySelector(`input[name="stage"][value="${d.stage || 'live'}"]`);
    if (stv) stv.checked = true;
    if (typeof d.progress === 'number') {
      $('progressRange').value = d.progress;
      $('progressVal').textContent = d.progress + '%';
    }
    $('etaInput').value = d.eta || '';
    applyStageFields();
    applyTypeFields();
    if (form.miniLink) form.miniLink.value = d.miniLink || '';

    coverUrl = d.image || '';
    qrUrl = d.qrcode || '';
    if (qrUrl) {
      $('qrPreviewImg').src = qrUrl;
      $('qrPreviewBox').style.display = 'block';
    }
    // 草稿里存过的作品图标（选填）：续填时把它显示出来
    favUrl = d.favicon || '';
    favCleared = false;
    if ($('favPreviewBox')) {
      if (favUrl) { $('favPreviewImg').src = favUrl; $('favPreviewBox').style.display = 'block'; }
      else { $('favPreviewImg').removeAttribute('src'); $('favPreviewBox').style.display = 'none'; }
    }
    // 2026-12-26：草稿带了图标直接 ok；没带的按草稿里已填的链接自动抓一次（抓不到再露手动区）
    resetFavAuto();
    setFavState(favUrl ? 'ok' : 'idle');
    scheduleFavAuto(300);
    // 实况图视频（选填）：续填时把草稿里已存的视频挂回预览
    liveUrl = d.liveVideo || '';
    liveCleared = false;
    liveRevokePick();
    if (form.liveVideo) form.liveVideo.value = '';
    liveSyncPreview();
    liveStatus(liveUrl ? '已有实况视频；重新选择可替换，点 ✕ 删除' : '');
    originalImages = Array.isArray(d.images) ? d.images.slice() : [];
    // 封面跟着第一张图走：把封面拼回列表第 0 位，界面上它仍是「首图」
    coverAutoSet = true;
    coverTakenFrom = null;
    galleryItems = (coverUrl && coverAutoSet)
      ? [{ kind: 'old', url: coverUrl }].concat(originalImages.map(u => ({ kind: 'old', url: u })))
      : originalImages.map(u => ({ kind: 'old', url: u }));
    if (coverUrl) coverTakenFrom = galleryItems[0];
    renderGalleryPreviews();
    syncDraftBar();   // 标题这时才填进表单，草稿条要在这之后刷新一次
    return true;
  }
  form.addEventListener('input', () => {
    clearTimeout(localDraftTimer);
    localDraftTimer = setTimeout(saveDraft, 400);
    scheduleDraftSave();
    if (draftId) syncDraftBar();   // 草稿条上的标题跟着改
  });
  form.addEventListener('change', () => {
    saveDraft();
    scheduleDraftSave(400);
  });

  // 标注开源时必须填写源码仓库地址，且必须落在开源代码托管站上（边填边提示，别等提交）
  function refreshRepoHint() {
    const el = $('repoHint');
    if (!el) return;
    const v = (form.repo.value || '').trim();
    const legacy = !!v && v === repoBaseline && !repoHostOk(v);
    const bad = !!v && !legacy && !repoHostOk(v);
    el.classList.toggle('err', bad);
    el.textContent = bad ? REPO_HINT_BAD : (legacy ? REPO_HINT_LEGACY : REPO_HINT_OK);
  }
  function updateRepoField() {
    const os = (form.querySelector('input[name="openSource"]:checked') || {}).value || '';
    const show = os === '1';
    $('repoField').style.display = show ? 'block' : 'none';
    const hint = $('osBonusHint');
    if (hint) hint.style.display = show ? 'block' : 'none';   // 开源奖励说明跟着显示
    form.repo.required = show;
    if (!show) form.repo.value = '';
    refreshRepoHint();
  }
  form.repo.addEventListener('input', refreshRepoHint);
  form.repo.addEventListener('blur', refreshRepoHint);
  form.querySelectorAll('input[name="openSource"]').forEach(r => r.addEventListener('change', updateRepoField));
  updateRepoFieldFn = updateRepoField;

  // 收费选择：三个并列选项（需要付费 / 灯火解锁 / 免费），「需要付费」排第一并注明形式可选
  // 只有「需要付费」展开收费形式；只有「需要灯火解锁」露出盏数输入。其余一律收起并把值清干净，
  // 否则用户来回切几下会残留「lamp + 形式=会员专享」这种互相矛盾的组合。
  function paidChoice() {
    const v = (form.querySelector('input[name="paid"]:checked') || {}).value || '';
    if (v === 'lamp') return { paid: '', paidModel: 'lamp' };
    if (v === '1') return { paid: '1', paidModel: (form.querySelector('input[name="paidModel"]:checked') || {}).value || '' };
    return { paid: '', paidModel: '' };
  }
  function updatePaidModelField() {
    const v = (form.querySelector('input[name="paid"]:checked') || {}).value || '';
    const picker = $('paidModelPicker');
    if (picker) picker.style.display = v === '1' ? 'flex' : 'none';
    if (v !== '1') {
      const none = form.querySelector('input[name="paidModel"][value=""]');
      if (none) none.checked = true;
    }
    const lampField = $('lampPriceField');
    if (lampField) lampField.style.display = v === 'lamp' ? 'block' : 'none';
    const hint = $('paidHint');
    if (hint) {
      hint.textContent = v === 'lamp'
        ? '灯火解锁：访客要先花灯火解锁，才看得到网页链接、下载链接和小程序码。卡片上会标「N 盏解锁」。'
        : v === '1'
          ? '需要付费：卡片上会标出具体收费形式——部分免费 / 会员专享 / 单篇购买 / 订阅制 / 一次买断 / 试用后付费（拿不准就选「形式不定」）。站内不代收钱，费用结算在你自己那边。'
          // 2026-12-04 送灯火入口下掉：原文案里「访客随时能送灯火」已不成立，改成点赞收藏口径
          : '免费作品不显示任何收费标记，访客可以自由点赞收藏；想设门槛就选「需要灯火解锁」或「需要付费（形式可选）」。';
    }
  }
  form.querySelectorAll('input[name="paid"]').forEach(r => r.addEventListener('change', updatePaidModelField));
  form.querySelectorAll('input[name="paidModel"]').forEach(r => r.addEventListener('change', () => {
    if (r.value) {
      const paidYes = form.querySelector('input[name="paid"][value="1"]');
      if (paidYes) paidYes.checked = true;
    }
    updatePaidModelField();
  }));
  // 编辑/草稿回填时把「作品上存的状态」映射回单选项：lamp 占一格，其余看 paid
  // 旧数据里的 donation（送灯火）已下线 → 回退成「免费（不标注）」
  function setPaidRadios(paidVal, paidModel) {
    const v = paidModel === 'lamp' ? 'lamp' : (paidVal ? '1' : '');
    const el = form.querySelector(`input[name="paid"][value="${v}"]`);
    if (el) el.checked = true;
    const pm = form.querySelector(`input[name="paidModel"][value="${paidModel === 'lamp' ? '' : (paidModel || '')}"]`);
    if (pm) pm.checked = true;
    updatePaidModelField();
  }

  editWorkFn = startEdit;
  // 2026-12-14：从作品详情整页进编辑（含站长编辑）时，详情被 hideModal 摘掉；
  // 点 × 关掉编辑弹窗必须把详情整页放回来，否则 URL 还停在 /w/xxx 但正文全空，只剩页头页脚和广告。
  let editFromDetail = false;
  function startEdit(w, opts = {}) {
    editId = w.id;
    editFromDetail = document.body.classList.contains('on-work');
    // 站长代改别人的作品：弹窗里把身份说清楚，免得改完以为是自己的
    const adminEdit = w.adminEdit === true && !w.owned;
    // 「找找」补全条带进来的：focus 指向缺的那一栏（intro=作品介绍 / positioning=一句话定位），
    // 展开一眼看懂 + 光标直接落进去，别让作者在长表单里自己找
    // 补全入口带进来的聚焦栏：intro / positioning = 找找条要的介绍信息，
    // miniLink = 小程序直达链接条要的链接（2026-12-14）。三者都让光标直接落进去，别让作者在长表单里找
    const gapFocus = opts.focus === 'positioning' || opts.focus === 'intro' || opts.focus === 'miniLink'
      ? opts.focus : '';
    setAgreeMode('edit');   // 编辑默认勾上：首次投稿已留过 agreeAt 凭据，这里只做轻量重申
    // 更新说明每次都从空开始：不回填上一次的话，免得作者只改个标题也把旧说明再推一遍
    if (form.updateNote) form.updateNote.value = '';
    hideModal(detailModal);
    $('modalTitle').textContent = adminEdit ? '站长编辑作品' : '编辑作品';
    $('formHint').textContent = (adminEdit
      ? `站长编辑 · 作者：${dname(w)} · 保存后立即生效`
      : `作者：${dname(w)} · 修改后立即生效`) +
      (gapFocus === 'miniLink' ? ' · 正在补全小程序直达链接'
        : (gapFocus ? ' · 正在补全「找找」要用的介绍信息' : ''));
    $('formHint').style.display = 'block';
    // 站长编辑：这件作品若设了认领暗号，明文从 ?edit=1 带回来了，只读展示方便核对 / 复制给作者。
    // 作者自己编辑走不到这个分支（服务端不下发明文），这一条保持收起。
    const accb = $('adminClaimCodeBar');
    if (accb) {
      const code = adminEdit ? (w.claimCodePlain || '') : '';
      accb.style.display = code ? 'flex' : 'none';
      if (code) {
        $('adminClaimCodeText').textContent = code;
        const bonus = w.claimBonusPlain;
        const bonusEl = $('adminClaimCodeBonus');
        if (bonusEl) {
          const pts = bonus && bonus.points > 0 ? bonus.points : 0;
          bonusEl.textContent = pts ? `另送 ${pts} 盏` : '';
          bonusEl.style.display = pts ? '' : 'none';
        }
      }
    }
    // 产品主页值照旧回填（2026-12-08：显隐改按形态判定，不再看 site 有没有值；老作品已存的产品主页
    // 不静默清掉，单 Web 作品只是不露框，作者切成多形态时这个值还能带出来）。
    form.site.value = w.site || ''; // 产品主页回填
    setSelectedTypes(typesOf(w));
    fillWorkTitle(w);
    form.prompt.value = w.intro || '';
    editOrigPrompt = String(w.intro || '');
    // 英文版内容回填（2026-12-03 /en）：作者存过英文就展开勾上，没存保持默认收起
    fillEnFields(w);
    setQuickLookValues(w);   // 「一眼看懂」回填（老作品多半是空的，空着就保持收起）
    posUI.reset();   // AI 提示条回到初始态：上一件作品的「已填入 / 确认替换」不能带进来
    if (gapFocus) { qlUI.setOpen(true); qlUI.paint(); }   // 补全进来直接展开：缺的那栏就藏在这一块里
    // 编辑回填：按形态的 links 优先，旧数据的单 link 落到第一个非小程序形态的输入框
    {
      const nonMini = typesOf(w).filter(t => t !== '小程序');
      const pv = Object.assign({}, w.links || {});
      if (w.link && nonMini.length && !Object.keys(pv).length) pv[nonMini[0]] = w.link;
      pendingLinkValues = Object.keys(pv).length ? pv : null;
    }
    setCats(Array.isArray(w.categories) && w.categories.length ? w.categories : [w.category].filter(Boolean));
    // 关键词回填：显示服务端存下的那一组（老作品上线时已自动配过），作者直接在上面改
    setKeywords(Array.isArray(w.keywords) ? w.keywords : []);
    kwTouched = true;   // 编辑状态下不再自动生成，免得把作者已经调好的词刷掉
    if (kwInput) kwInput.value = '';
    const osVal = w.openSource === true ? '1' : w.openSource === false ? '0' : '';
    const osInput = form.querySelector(`input[name="openSource"][value="${osVal}"]`);
    if (osInput) osInput.checked = true;
    setPaidRadios(!!w.paid, w.paidModel);
    if (form.lampPrice) form.lampPrice.value = w.lampPrice || 1;
    updatePaidModelField();
    form.repo.value = w.repo || '';
    repoBaseline = form.repo.value.trim();
    updateRepoFieldFn();
    newCatInput.style.display = 'none';
    $('submitBtn').textContent = '保存修改';
    galleryItems.forEach(it => { if (it.kind === 'new') URL.revokeObjectURL(it.src); });
    originalImages = (w.images || []).slice();
    // 封面跟着第一张图走：把原封面拼回列表第 0 位当「首图」，拖动换位即换封面
    coverAutoSet = true;
    coverTakenFrom = null;
    coverUrl = w.image || '';
    galleryItems = (coverUrl && coverAutoSet)
      ? [{ kind: 'old', url: coverUrl }].concat(originalImages.map(u => ({ kind: 'old', url: u })))
      : originalImages.map(u => ({ kind: 'old', url: u }));
    if (coverUrl) coverTakenFrom = galleryItems[0];
    qrCleared = false;
    renderGalleryPreviews();
    // 当前状态回填：预告作品打开编辑页时能直接改完成度 / 预计上线 / 一键转正
    const stRadio = form.querySelector(`input[name="stage"][value="${stageOf(w)}"]`);
    if (stRadio) stRadio.checked = true;
    // 定时发布回填：只有「还没到点」的定时作品才显示定时态并可改期；已上线的作品不给倒退回定时
    editScheduledIso = (w.publishAt && w.scheduledPending) ? w.publishAt : '';
    if (editScheduledIso) setPublishMode('scheduled', w.publishAt);
    else setPublishMode('now');
    applyStageFields();   // 同步定时区块显隐（wip / 等审核作品会强制回到「立即」）
    if (typeof w.progress === 'number') {
      $('progressRange').value = w.progress;
      $('progressVal').textContent = w.progress + '%';
    } else {
      $('progressRange').value = 40;
      $('progressVal').textContent = '40%';
    }
    $('etaInput').value = w.eta || '';
    applyStageFields();
    applyTypeFields();
    if (form.miniLink) form.miniLink.value = w.miniLink || '';
    if (w.qrcode) {
      $('qrPreviewImg').src = w.qrcode;
      $('qrPreviewBox').style.display = 'block';
    } else {
      $('qrPreviewBox').style.display = 'none';
    }
    // 作品图标（选填）回填：编辑已有作品时把已存的图标显示出来，方便换 / 删
    favUrl = w.favicon || '';
    favCleared = false;
    if ($('favPreviewBox')) {
      if (favUrl) { $('favPreviewImg').src = favUrl; $('favPreviewBox').style.display = 'block'; }
      else { $('favPreviewImg').removeAttribute('src'); $('favPreviewBox').style.display = 'none'; }
    }
    // 2026-12-26：已有图标直接 ok；没有图标的旧作品按当前链接自动抓一次（抓不到再露手动区）
    resetFavAuto();
    setFavState(favUrl ? 'ok' : 'idle');
    scheduleFavAuto(300);
    // 实况图视频（选填）回填：编辑已有作品时把已存的视频显示出来，方便换 / 删
    liveUrl = w.liveVideo || '';
    liveCleared = false;
    liveRevokePick();
    if (form.liveVideo) form.liveVideo.value = '';
    liveSyncPreview();
    liveStatus(liveUrl ? '已有实况视频；重新选择可替换，点 ✕ 删除' : '');
    showModal(uploadModal);
    // 补全入口：弹窗展开后再把光标送到缺的那一栏（等一拍布局稳定，smooth 滚到中间）
    if (gapFocus) {
      const el = gapFocus === 'positioning' ? form.positioning
        : (gapFocus === 'miniLink' ? form.miniLink : form.prompt);
      if (el) setTimeout(() => {
        try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }); } catch {}
      }, 160);
      // 缺的是定位句：人已经点过「补全」了，别再让他自己找按钮 —— 空着就直接提炼一次。
      // 介绍不够 30 字时 gen 内部会拦下请求、把出口指回介绍栏（不硬写）。
      if (gapFocus === 'positioning' && !String(form.positioning.value || '').trim()) {
        setTimeout(() => { posUI.gen({ auto: true }); }, 460);   // 等滚动落定，提示条出现在视野里
      }
    }
  }

  async function tryCloseUpload() {
    // /publish 是独立页，没有「关闭弹窗」这回事；Esc / 点旧关闭按钮都不该把页面清空
    if (document.body.classList.contains('publish-page-mode')) return;
    if (!editId && uploadDirty()) {
      if (state.user) {
        // 服务端草稿是真存（连图片），存好再关，不用拿「会不会丢」去问用户
        const ok = await syncDraft();
        if (ok) showToast('已存进草稿箱，下次打开接着填', undefined, 'ok');
        else if (!confirm('草稿没存上（网络异常或草稿已满 3 份），现在关闭会丢掉这次填的内容。确定关闭吗？')) return;
      } else {
        saveDraft();
        if (!confirm('内容还没提交，已存为浏览器草稿，下次打开「提交作品」会恢复（图片需重新选择）。确定关闭吗？')) return;
      }
    }
    hideModal(uploadModal);
    resetUploadForm();
    // 详情整页进来的编辑：点 × 取消后放回详情（保存成功走 openWork 那条路，不在这里）
    if (editFromDetail) {
      editFromDetail = false;
      document.body.classList.add('on-work');
      detailModal.style.display = 'flex';
    }
  }

  // ---- 草稿选择层：只有 2 份以上才弹，1 份直接续填不打扰 ----
  function draftTimeText(iso) {
    const t = new Date(iso || 0).getTime();
    if (!t) return '';
    const d = Date.now() - t;
    if (d < 60e3) return '刚刚保存';
    if (d < 3600e3) return Math.floor(d / 60e3) + ' 分钟前';
    if (d < 86400e3) return Math.floor(d / 3600e3) + ' 小时前';
    if (d < 30 * 86400e3) return Math.floor(d / 86400e3) + ' 天前';
    return new Date(t).toLocaleDateString('zh-CN');
  }
  async function showDraftPicker(list) {
    const body = $('draftPickBody');
    const rows = list.map(d => `
      <div class="draft-row" data-id="${escapeHtml(d.id)}">
        <div class="draft-thumb">${d.cover ? `<img src="${escapeHtml(d.cover)}" alt="" />` : '<span>无封面</span>'}</div>
        <div class="draft-info">
          <b>${escapeHtml(d.title || '未命名草稿')}</b>
          <span>${draftTimeText(d.updatedAt)}${d.imageCount ? ` · ${d.imageCount} 张宣传图` : ''}</span>
        </div>
        <button type="button" class="draft-del" data-del="${escapeHtml(d.id)}" title="删除这份草稿">✕</button>
      </div>`).join('');
    const full = list.length >= draftMax;   // 存满 3 份时「新建」只剩提示作用，点了别把人送进空白表单
    body.innerHTML = rows + `
      <div class="draft-row draft-new${full ? ' draft-new-full' : ''}" data-id="">
        <div class="draft-thumb draft-thumb-new">＋</div>
        <div class="draft-info"><b>${full ? `草稿箱已满（${draftMax} 份）` : '新建一份'}</b><span>${full ? '先点右上角 ✕ 删掉一份，才能再开新的' : '从空白开始，上面这些草稿继续留着'}</span></div>
      </div>`;
    body.querySelectorAll('.draft-del').forEach(btn => {
      btn.onclick = async e => {
        e.stopPropagation();
        const id = btn.dataset.del;
        if (!confirm('删除这份草稿？里面的图片也会一起删掉，不能恢复。')) return;
        try {
          const r = await fetch('/api/drafts/' + encodeURIComponent(id), { method: 'DELETE' });
          if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || '删除失败'); }
          const left = list.filter(x => x.id !== id);
          draftHint = left.length;   // 删完立刻把角标数字改对
          paintDraftHint();
          if (!left.length) {
            hideModal($('draftPickModal'));
            resetUploadForm();
            openSubmissionForm();
            return;
          }
          showDraftPicker(left);   // 重绘剩下的
        } catch (err) { showToast(err.message, undefined, 'err'); }
      };
    });
    body.querySelectorAll('.draft-row').forEach(row => {
      row.onclick = async () => {
        const id = row.dataset.id;
        // 满格时先拦下，别 hideModal 之后才发现开不了新的（选择层一起没了）
        if (!id && full) { showToast(`草稿最多存 ${draftMax} 份，先点 ✕ 删掉一份`, 4200, 'err'); return; }
        hideModal($('draftPickModal'));
        if (!id) {   // 新建
          resetUploadForm();
          openSubmissionForm();
          return;
        }
        try {
          const r = await fetch('/api/drafts/' + encodeURIComponent(id));
          const data = await r.json();
          if (!r.ok || !data.draft) throw new Error(data.error || '草稿打不开了');
          resetUploadForm();
          applyDraft(data.draft);
          openSubmissionForm();
          showToast('已恢复草稿，文字和图片都在', undefined, 'ok');
        } catch (err) { showToast(err.message, undefined, 'err'); }
      };
    });
    showModal($('draftPickModal'));
  }
  const draftPickModalEl = $('draftPickModal');
  if (draftPickModalEl) {
    const closePick = () => { hideModal(draftPickModalEl); resetUploadForm(); };
    $('closeDraftPick').onclick = closePick;
    draftPickModalEl.onclick = e => { if (e.target === draftPickModalEl) closePick(); };
  }

  // 作品介绍「AI 帮写」：只回填草稿，不提交、不写库；生成后作者随便改
  let aiIntroDraft = '';
  const aiIntroBtn = document.getElementById('aiIntroBtn');
  if (aiIntroBtn) aiIntroBtn.onclick = async () => {
    const form = document.getElementById('uploadForm');
    if (!form) return;
    const nameEl = form.querySelector('[name="wname"]');
    const tagEl = form.querySelector('[name="wtag"]');
    const nt = ((nameEl && nameEl.value) || '').trim();
    const tt = ((tagEl && tagEl.value) || '').trim();
    const title = nt + (tt ? ' ' + tt : '');
    if (title.length < 2) {
      showToast('先填作品名字，AI 才知道写什么', undefined, 'err');
      if (nameEl) nameEl.focus();
      return;
    }
    const ta = form.querySelector('textarea[name="prompt"]');
    if (!ta) return;
    const picked = sel => Array.from(document.querySelectorAll(sel + ' input:checked')).map(i => i.value).filter(Boolean);
    const linkEl = form.querySelector('[name="site"]');
    const old = ta.value.trim();
    const label = aiIntroBtn.innerHTML;
    aiIntroBtn.disabled = true;
    aiIntroBtn.textContent = '生成中…';
    try {
      const r = await fetch('/api/ai/intro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          categories: picked('#catPicker'),
          types: picked('#typePicker'),
          link: linkEl ? linkEl.value.trim() : ''
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(d.error || '生成失败，先手动写一句吧', undefined, 'err'); return; }
      if (old) {
        // 原文还在：不直接动文本框，弹选择框让作者决定「替换」还是「追加」
        aiIntroDraft = d.text || '';
        const pv = $('aiIntroPreview');
        if (pv) pv.textContent = aiIntroDraft;
        showModal($('aiIntroPickModal'));
      } else {
        ta.value = d.text;
        ta.dispatchEvent(new Event('input', { bubbles: true }));   // 让字数/预览跟着刷新
        showToast('草稿已填入，改完再提交', undefined, 'ok');
        ta.focus();
        try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch { /* ignore */ }
      }
    } catch {
      showToast('网络异常，先手动写一句吧', undefined, 'err');
    } finally {
      aiIntroBtn.disabled = false;
      aiIntroBtn.innerHTML = label;
    }
  };

  // AI 帮写选择框：替换 / 追加二选一，直接关掉就不动原文
  const aiIntroPickEl = $('aiIntroPickModal');
  if (aiIntroPickEl) {
    const applyIntro = mode => {
      const form = document.getElementById('uploadForm');
      const ta = form && form.querySelector('textarea[name="prompt"]');
      hideModal(aiIntroPickEl);
      if (!ta) return;
      if (mode === 'replace') {
        ta.value = aiIntroDraft;
      } else {
        const cur = ta.value.trim();
        ta.value = (cur ? cur + '\n\n' : '') + aiIntroDraft;
      }
      ta.dispatchEvent(new Event('input', { bubbles: true }));   // 让字数/预览跟着刷新
      const curLen = introPlainLen(ta.value);
      const head = mode === 'replace' ? '已替换原文' : '草稿已追加在下面';
      if (curLen < 80) showToast(`${head}，现在 ${curLen} 字，还差 ${80 - curLen} 字（可再点「AI 润色」或手动补两句）`, 5000);
      else showToast(`${head}，改完再提交`, undefined, 'ok');
      ta.focus();
      try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch { /* ignore */ }
    };
    $('aiIntroReplace').onclick = () => applyIntro('replace');
    $('aiIntroAppend').onclick = () => applyIntro('append');
    $('closeAiIntroPick').onclick = () => hideModal(aiIntroPickEl);
    aiIntroPickEl.onclick = e => { if (e.target === aiIntroPickEl) hideModal(aiIntroPickEl); };
  }

  // 作品介绍「AI 润色」（2026-12-24）：作者已有草稿时用，保留原意、扩写到 80 字以上。
  // 和「AI 帮写」共用 /api/ai/intro（带 draft 服务端就走润色，还会顺手读一眼作品网址核对事实）；
  // 结果同样进「替换 / 追加」选择框，不直接覆盖原文，作者自己决定怎么用。
  const aiPolishBtn = document.getElementById('aiPolishBtn');
  if (aiPolishBtn) aiPolishBtn.onclick = async () => {
    const formEl = document.getElementById('uploadForm');
    if (!formEl) return;
    const ta = formEl.querySelector('textarea[name="prompt"]');
    if (!ta) return;
    const draft = ta.value.trim();
    if (draft.length < 10) {
      showToast('先在「作品介绍」里写两句（做什么、给谁用），AI 才好帮你润色；还没写就点「AI 帮写」', undefined, 'err');
      ta.focus();
      return;
    }
    const nameEl = formEl.querySelector('[name="wname"]');
    const tagEl = formEl.querySelector('[name="wtag"]');
    const nt = ((nameEl && nameEl.value) || '').trim();
    const tt = ((tagEl && tagEl.value) || '').trim();
    const title = nt + (tt ? ' ' + tt : '');
    if (title.length < 2) {
      showToast('先填作品名字，AI 才知道写什么', undefined, 'err');
      if (nameEl) nameEl.focus();
      return;
    }
    const picked = sel => Array.from(document.querySelectorAll(sel + ' input:checked')).map(i => i.value).filter(Boolean);
    const webEl = formEl.querySelector('input[data-ltype="Web"]');
    const siteEl = formEl.querySelector('[name="site"]');
    const linkVal = ((webEl && webEl.value) || (siteEl && siteEl.value) || '').trim();
    const label = aiPolishBtn.innerHTML;
    aiPolishBtn.disabled = true;
    aiPolishBtn.textContent = '润色中…';
    try {
      const r = await fetch('/api/ai/intro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          categories: picked('#catPicker'),
          types: picked('#typePicker'),
          link: linkVal,
          draft
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(d.error || '润色失败，先手动改改吧', undefined, 'err'); return; }
      aiIntroDraft = d.text || '';
      const pv = $('aiIntroPreview');
      if (pv) pv.textContent = aiIntroDraft;
      showModal($('aiIntroPickModal'));
    } catch {
      showToast('网络异常，先手动改改吧', undefined, 'err');
    } finally {
      aiPolishBtn.disabled = false;
      aiPolishBtn.innerHTML = label;
    }
  };

  // 「一句话定位」的 AI 写一句：从作者自己的作品介绍里提炼（服务端只做概括，不加事实）。
  // 两条体验底线：
  // · 介绍太短（<30 字）连请求都不发 —— 没依据时模型只会编，不如把出口指回介绍栏；
  // · 已有定位句时不静默覆盖 —— 第一次点只提醒「这会替换你写的这一句」，再点一次才换。
  {
    const posBtn = $('aiPosBtn');
    const posEl = $('qlPositioning');
    const hintEl = $('aiPosHint');
    const goEl = $('aiPosGoIntro');
    const DEFAULT_HINT = '从上面的作品介绍里提炼，生成后自己改';
    const formEl = () => document.getElementById('uploadForm');
    const introEl = () => { const f = formEl(); return f ? f.querySelector('textarea[name="prompt"]') : null; };
    const introText = () => ((introEl() && introEl().value) || '').trim();
    const titleText = () => {
      const f = formEl();
      if (!f) return '';
      const n = f.querySelector('[name="wname"]'), t = f.querySelector('[name="wtag"]');
      return (((n && n.value) || '').trim() + ' ' + ((t && t.value) || '').trim()).trim();
    };
    const setHint = (txt, tone) => {
      if (!hintEl) return;
      hintEl.textContent = txt || DEFAULT_HINT;
      hintEl.classList.toggle('is-busy', tone === 'busy');
      hintEl.classList.toggle('is-ok', tone === 'ok');
      hintEl.classList.toggle('is-err', tone === 'err');
    };
    const focusIntro = () => {
      const ta = introEl();
      if (!ta) return;
      try { ta.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {}
      ta.focus({ preventScroll: true });
    };

    const label0 = posBtn ? posBtn.innerHTML : '';   // 初始文案（图标已被渲染成 svg，别重写字符串）
    const gen = async ({ auto = false } = {}) => {
      if (!posBtn || !posEl || posBtn.dataset.busy === '1') return;
      const intro = introText();
      if (intro.length < 30) {
        setHint('定位句得从作品介绍里提炼 —— 先写两句「它是什么、怎么用」', 'err');
        if (goEl) goEl.hidden = false;
        if (!auto) { showToast('先写两句作品介绍，AI 才有依据；不然它只会编', undefined, 'err'); focusIntro(); }
        return;
      }
      if (goEl) goEl.hidden = true;
      // 手写过的句子不静默覆盖：第一次点只警告，再点一次才换
      if (!auto && posEl.value.trim() && posBtn.dataset.arm !== '1') {
        posBtn.dataset.arm = '1';
        setHint('这会替换你写的这一句 —— 想换就再点一次「AI 写一句」', 'err');
        return;
      }
      const label = posBtn.innerHTML;
      posBtn.dataset.busy = '1';
      posBtn.disabled = true;
      posBtn.textContent = '生成中…';
      setHint(auto ? '正在从你的作品介绍里提炼…' : '正在提炼…', 'busy');
      try {
        const picked = sel => Array.from(document.querySelectorAll(sel + ' input:checked')).map(i => i.value).filter(Boolean);
        const r = await fetch('/api/ai/positioning', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: titleText(),
            prompt: intro,
            category: picked('#catPicker')[0] || '',
            types: picked('#typePicker')
          })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          // 自动来的（补全条点进来）用中性提示：没配 key / 模型抽风是站里的事，
          // 别在作者刚打开表单时就甩一行红字，像他做错了什么
          if (auto) { setHint('没能自动提炼，直接写一句也一样', ''); return; }
          setHint(d.error || '生成失败，先手动写一句吧', 'err');
          showToast(d.error || '生成失败，先手动写一句吧', undefined, 'err');
          return;
        }
        posEl.value = d.text;
        posEl.dispatchEvent(new Event('input', { bubbles: true }));   // 字数跟着刷新
        setHint('AI 草稿已填入 —— 核对一下，改完保存', 'ok');
        if (!auto) showToast('草稿已填入，改完再保存', undefined, 'ok');
        posEl.focus({ preventScroll: true });
        try { posEl.setSelectionRange(posEl.value.length, posEl.value.length); } catch { /* ignore */ }
      } catch {
        setHint(auto ? '没能自动提炼，直接写一句也一样' : '网络异常，先手动写一句吧', auto ? '' : 'err');
        if (!auto) showToast('网络异常，先手动写一句吧', undefined, 'err');
      } finally {
        posBtn.dataset.busy = '';
        posBtn.disabled = false;
        posBtn.innerHTML = label;
      }
    };

    if (posBtn) posBtn.onclick = () => gen();
    if (goEl) goEl.onclick = focusIntro;
    // 作者一开始动这个框就撤掉「确认替换」的武装，别让几秒前的状态生效
    if (posEl) posEl.addEventListener('input', () => { if (posBtn) posBtn.dataset.arm = ''; });
    posUI.gen = gen;
    posUI.reset = () => {
      if (posBtn) { posBtn.dataset.arm = ''; posBtn.disabled = false; posBtn.innerHTML = label0; }
      if (goEl) goEl.hidden = true;
      setHint(DEFAULT_HINT, '');
    };
  }

  // AI 全套文案包（2026-12-31）：付费 AI 模型（默认智谱 glm-4.7-flash，可切 DeepSeek）生成中英文介绍、定位、关键词与四版推广文案。
  // 付费走统一余额；这里只回填草稿，绝不自动提交。原有免费 AI 帮写/润色保持不动。
  {
    const btn = $('aiPackageBtn');
    const modal = $('aiPackageModal');
    if (btn && modal) {
    const confirmBox = $('aiPackageConfirm');
    const loadingBox = $('aiPackageLoading');
    const errorBox = $('aiPackageError');
    const errorText = $('aiPackageErrorText');
    const resultBox = $('aiPackageResult');
    const goBtn = $('aiPackageGo');
    const retryBtn = $('aiPackageRetry');
    const closeBtn = $('aiPackageClose');
    let cfg = null;
    let phase = 'confirm';
    let lastPayload = null;
    let errorAction = 'retry';
    const yuan = fen => '¥' + (Math.max(0, Number(fen) || 0) / 100).toFixed(2);
    const setPhase = next => {
      phase = next;
      confirmBox.hidden = next !== 'confirm';
      loadingBox.hidden = next !== 'loading';
      errorBox.hidden = next !== 'error';
      resultBox.hidden = next !== 'result';
      if (closeBtn) closeBtn.disabled = next === 'loading';
    };
    const close = () => { if (phase !== 'loading') hideModal(modal); };
    if (closeBtn) closeBtn.onclick = close;
    if ($('aiPackageCancel')) $('aiPackageCancel').onclick = close;
    if ($('aiPackageErrorClose')) $('aiPackageErrorClose').onclick = close;

    const loadConfig = async () => {
      const r = await fetch('/api/ai/package/config', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '读取服务状态失败');
      return d;
    };
    const showConfig = c => {
      cfg = c;
      const price = yuan(c.priceFen);
      if ($('aiPackagePrice')) $('aiPackagePrice').textContent = price;
      if ($('aiPackageConfirmPrice')) $('aiPackageConfirmPrice').textContent = price;
      if ($('aiPackageTipPrice')) $('aiPackageTipPrice').textContent = price;
      if ($('aiPackageBalance')) $('aiPackageBalance').textContent = yuan(c.balanceFen);
      if ($('aiPackageProvider')) $('aiPackageProvider').textContent = c.providerLabel || '当前 AI 模型';
      if (goBtn) goBtn.textContent = c.balanceFen < c.priceFen ? '余额不足，去充值' : '确认生成';
    };
    loadConfig().then(c => {
      if (c.enabled) { btn.hidden = false; showConfig(c); }
    }).catch(() => { /* 状态接口失败时不打扰投稿，点击时再报 */ });

    const buildPayload = requestId => {
      const linkEl = form.querySelector('input[data-ltype="Web"]');
      const siteEl = form.querySelector('[name="site"]');
      return {
        requestId,
        title: workTitleVal(),
        draft: String(form.prompt.value || ''),
        categories: selectedCats(),
        types: selectedTypes(),
        link: String((linkEl && linkEl.value) || (siteEl && siteEl.value) || '').trim(),
        positioning: String(form.positioning.value || ''),
        problem: String(form.problem.value || ''),
        audience: String(form.audience.value || ''),
        steps: String(form.steps.value || ''),
        diff: String(form.diff.value || '')
      };
    };
    const showError = (msg, action) => {
      errorAction = action || 'retry';
      if (errorText) errorText.textContent = msg;
      if (retryBtn) retryBtn.textContent = errorAction === 'recharge' ? '去充值' : '重试';
      setPhase('error');
    };
    const generate = async payload => {
      if (!payload) return;
      if (cfg && cfg.balanceFen < cfg.priceFen) {
        showError('余额不足，先去充值再生成。本次没有扣费。', 'recharge');
        return;
      }
      lastPayload = payload;
      setPhase('loading');
      try {
        const r = await fetch('/api/ai/package', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          showError(d.error || '生成失败，请稍后再试', r.status === 402 ? 'recharge' : 'retry');
          return;
        }
        const draft = d.draft || {};
        const put = (id, val) => { const el = $(id); if (el) el.value = val || ''; };
        put('aiPkgIntro', draft.intro);
        put('aiPkgTitleEn', draft.titleEn);
        put('aiPkgSummaryEn', draft.summaryEn);
        put('aiPkgIntroEn', draft.introEn);
        put('aiPkgPositioning', draft.positioning);
        put('aiPkgKeywords', (draft.keywords || []).join('、'));
        const promo = draft.promo || {};
        put('aiPkgWechat', promo.wechat);
        put('aiPkgV2ex', promo.v2ex);
        put('aiPkgJuejin', promo.juejin);
        put('aiPkgX', promo.x);
        if (d.balance) {
          cfg = Object.assign({}, cfg || {}, { balanceFen: d.balance.balanceFen });
          showConfig(cfg);
        }
        setPhase('result');
      } catch {
        showError('网络异常，本次若已扣费会自动退回；也可以点重试。', 'retry');
      }
    };

    if (btn) btn.onclick = async () => {
      if (!state.user) { showToast('先登录，再用余额生成全套文案', undefined, 'err'); return; }
      try {
        const c = await loadConfig();
        if (!c.enabled) { showToast('AI 全套包装暂未开启，先用免费 AI 帮写也可以', undefined, 'err'); return; }
        showConfig(c);
        if (!workTitleVal().trim()) {
          showToast('先填作品名字，AI 才知道写什么', undefined, 'err');
          const n = form.querySelector('[name="wname"]');
          if (n) n.focus();
          return;
        }
        setPhase('confirm');
        showModal(modal);
      } catch (e) {
        showToast(e.message || '服务暂时不可用', undefined, 'err');
      }
    };
    if (goBtn) goBtn.onclick = () => {
      if (!cfg) return;
      if (cfg.balanceFen < cfg.priceFen) { hideModal(modal); navigate('/wallet'); return; }
      const id = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? window.crypto.randomUUID()
        : ('aipkg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));
      generate(buildPayload(id));
    };
    if (retryBtn) retryBtn.onclick = () => {
      if (errorAction === 'recharge') { hideModal(modal); navigate('/wallet'); return; }
      if (lastPayload) generate(lastPayload);   // 同一 requestId：失败已退款，重试不会重复收费
    };

    const copyText = async text => {
      const s = String(text || '');
      if (!s) { showToast('没有可复制的内容', undefined, 'err'); return; }
      try {
        if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(s);
        else {
          const ta = document.createElement('textarea');
          ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          document.execCommand('copy'); ta.remove();
        }
        showToast('已复制', undefined, 'ok');
      } catch { showToast('复制失败，请手动选择文字复制', undefined, 'err'); }
    };
    modal.addEventListener('click', e => {
      const b = e.target.closest('.aipkg-copy');
      if (!b) return;
      const el = $(b.dataset.copy);
      if (el) copyText(el.value);
    });
    if ($('aiPkgCopyAll')) $('aiPkgCopyAll').onclick = () => {
      const parts = [
        '【中文介绍】\n' + ($('aiPkgIntro') || {}).value,
        '【英文标题】\n' + ($('aiPkgTitleEn') || {}).value,
        '【英文摘要】\n' + ($('aiPkgSummaryEn') || {}).value,
        '【英文介绍】\n' + ($('aiPkgIntroEn') || {}).value,
        '【一句话定位】\n' + ($('aiPkgPositioning') || {}).value,
        '【搜索关键词】\n' + ($('aiPkgKeywords') || {}).value,
        '【公众号】\n' + ($('aiPkgWechat') || {}).value,
        '【V2EX】\n' + ($('aiPkgV2ex') || {}).value,
        '【掘金】\n' + ($('aiPkgJuejin') || {}).value,
        '【X】\n' + ($('aiPkgX') || {}).value
      ];
      copyText(parts.filter(x => x.split('\n').slice(1).join('').trim()).join('\n\n'));
    };
    if ($('aiPkgApply')) $('aiPkgApply').onclick = () => {
      const overwrite = !!($('aiPkgOverwrite') && $('aiPkgOverwrite').checked);
      const put = (name, val) => {
        const el = form.querySelector(`[name="${name}"]`);
        if (!el || !val) return false;
        if (!overwrite && String(el.value || '').trim()) return false;
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      };
      const filled = [];
      if (put('prompt', ($('aiPkgIntro') || {}).value)) filled.push('中文介绍');
      if (put('titleEn', ($('aiPkgTitleEn') || {}).value)) filled.push('英文标题');
      if (put('summaryEn', ($('aiPkgSummaryEn') || {}).value)) filled.push('英文摘要');
      if (put('introEn', ($('aiPkgIntroEn') || {}).value)) filled.push('英文介绍');
      if (put('positioning', ($('aiPkgPositioning') || {}).value)) filled.push('定位');
      const kws = String(($('aiPkgKeywords') || {}).value || '').split(/[、,，\s]+/).filter(Boolean).slice(0, 6);
      if (kws.length && (overwrite || !kwList.length)) { setKeywords(kws); kwTouched = true; filled.push('关键词'); }
      const enToggle = $('enToggle'), enFields = $('enFields');
      if (enToggle && enFields && (form.titleEn.value || form.summaryEn.value || form.introEn.value)) {
        enToggle.checked = true; enFields.hidden = false;
      }
      const qlBody = $('qlBody'), qlToggle = $('qlToggle');
      if (qlBody && qlToggle && (form.positioning.value || form.problem.value || form.audience.value || form.steps.value || form.diff.value)) {
        qlBody.hidden = false; qlToggle.setAttribute('aria-expanded', 'true'); qlToggle.classList.add('is-open');
      }
      hideModal(modal);
      showToast(filled.length ? `已填入：${filled.join('、')}。核对后再提交` : '已有内容没动；需要覆盖可重新勾选覆盖选项', filled.length ? undefined : 'err');
    };
    }
  }

  // 「一眼看懂」折叠块：默认收起（不吓人），填过内容就自动展开（编辑老作品时直接看到现状）。
  // 五个框全是选填，服务端不拦；这里只管展开/收起和字数，别加校验。
  {
    const qlBody = $('qlBody');
    const qlToggle = $('qlToggle');
    if (qlBody && qlToggle) {
      const setOpen = open => {
        qlBody.hidden = !open;
        qlToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        qlToggle.classList.toggle('is-open', !!open);
      };
      qlToggle.onclick = () => setOpen(qlBody.hidden);
      const paint = () => {
        qlBody.querySelectorAll('[maxlength]').forEach(el => {
          const out = qlBody.querySelector(`.ql-count[data-for="${el.id}"]`);
          if (!out) return;
          // 步骤按「行数」算更有意义（写满 5 行就是上限），其余按字数
          const isSteps = el.id === 'qlSteps';
          const n = isSteps
            ? el.value.split('\n').filter(x => x.trim()).length
            : el.value.trim().length;
          const max = isSteps ? 5 : el.maxLength;
          out.textContent = isSteps ? `${n}/${max} 步` : `${n}/${max}`;
          out.classList.toggle('is-full', n >= max);
        });
      };
      qlBody.addEventListener('input', paint);
      qlUI.setOpen = setOpen;
      qlUI.paint = paint;
      setOpen(false);
      paint();
    }
  }

  // 「AI 补这四项」：解决什么 / 适合谁 / 上手几步 / 和同类比（定位句一般已经有了）。
  // 只把文案填进输入框 —— 不提交、不写库，作者核对后自己保存；
  // 已经有内容的框一律不覆盖（作者手写的优先），AI 只补空位，原文没依据的项留空。
  {
    const qlAiBtn = $('qlAiBtn');
    if (qlAiBtn) qlAiBtn.onclick = async () => {
      const form = document.getElementById('uploadForm');
      if (!form) return;
      const nameEl = form.querySelector('[name="wname"]');
      const tagEl = form.querySelector('[name="wtag"]');
      const ta = form.querySelector('textarea[name="prompt"]');
      const title = (((nameEl && nameEl.value) || '').trim() + ' ' + ((tagEl && tagEl.value) || '').trim()).trim();
      if (title.length < 2) {
        showToast('先填作品名字，AI 才知道写什么', undefined, 'err');
        if (nameEl) nameEl.focus();
        return;
      }
      const promptText = ((ta && ta.value) || '').trim();
      if (promptText.length < 30) {
        showToast('先在「作品介绍」里写两三句（做什么、怎么用），AI 才有依据；介绍太短它只会编', undefined, 'err');
        if (ta) ta.focus();
        return;
      }
      const picked = sel => Array.from(document.querySelectorAll(sel + ' input:checked')).map(i => i.value).filter(Boolean);
      const cats = picked('#catPicker');
      const posEl = $('qlPositioning');
      const label = qlAiBtn.innerHTML;
      qlAiBtn.disabled = true;
      qlAiBtn.innerHTML = '<i class="ico" data-ico="bolt"></i> 生成中…';
      try {
        const r = await fetch('/api/ai/quicklook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            prompt: promptText,
            positioning: posEl ? posEl.value.trim() : '',
            category: cats[0] || '',
            types: picked('#typePicker')
          })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { showToast(d.error || '生成失败，先手动填吧', undefined, 'err'); return; }
        if (d.empty) { showToast(d.error || '原文信息太少，AI 提炼不出有依据的内容', undefined, 'err'); return; }

        const filled = [], kept = [], blank = [];
        const put = (id, name, val) => {
          const el = $(id);
          if (!el) return;
          if (el.value.trim()) { kept.push(name); return; }   // 作者写过的不动
          if (!val) { blank.push(name); return; }
          el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));   // 让字数/预览跟着刷新
          filled.push(name);
        };
        put('qlProblem', '解决什么', d.problem);
        put('qlAudience', '适合谁', d.audience);
        put('qlSteps', '上手几步', Array.isArray(d.steps) ? d.steps.join('\n') : '');
        put('qlDiff', '和同类比', d.diff);

        if (filled.length) {
          if (qlUI.setOpen) qlUI.setOpen(true);
          if (qlUI.paint) qlUI.paint();
          const block = $('qlBlock');
          if (block) block.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        const tail = blank.length ? `；原文没依据：${blank.join('、')}` : '';
        if (filled.length) showToast(`已补 ${filled.length} 项（${filled.join('、')}）${kept.length ? `，${kept.join('、')} 原有内容没动` : ''}${tail}。保存前请核对`, undefined, 'ok');
        else if (kept.length) showToast(`这四项都已有内容，AI 没有覆盖${tail}`, undefined, 'ok');
        else showToast(`AI 没能提炼出有依据的内容${tail}，建议手动补两句介绍`, undefined, 'err');
      } catch {
        showToast('网络异常，先手动填吧', undefined, 'err');
      } finally {
        qlAiBtn.disabled = false;
        qlAiBtn.innerHTML = label;
      }
    };
  }

  startNewSubmission = async () => {
    // 未登录也允许打开投稿表单（匿名需审核），登录后再提交换免审
    resetUploadForm();
    if (state.user) {
      // 登录用户走服务端草稿：0 份空白、1 份直接续填、多份让用户挑
      let list = [];
      try {
        const r = await fetch('/api/drafts');
        const data = await r.json();
        list = (data && data.items) || [];
        draftMax = Number(data && data.max) || draftMax;
      } catch {}
      draftHint = list.length;   // 顺手校准角标，省一次请求
      paintDraftHint();
      if (list.length >= 2) { showDraftPicker(list); return; }
      if (list.length === 1) {
        try {
          const r2 = await fetch('/api/drafts/' + encodeURIComponent(list[0].id));
          const d2 = await r2.json();
          if (d2 && d2.draft && applyDraft(d2.draft)) {
            openSubmissionForm();
            showToast('已恢复草稿，文字和图片都在', undefined, 'ok');
            return;
          }
        } catch {}
      }
      openSubmissionForm();
      return;
    }
    const restored = restoreDraft();
    openSubmissionForm();
    if (restored) showToast('已恢复上次未提交的草稿（图片需重新选择）', undefined, 'ok');
  };
  // 站内所有「提交作品」入口（＋菜单 / hero / 指南 CTA / 我的页…）都走这里，
  // 当前页跳 /publish；已经在发布页则切回普通作品并滚回顶部，不清空填到一半的表单。
  $('openUpload').onclick = () => {
    if (zmPath() === '/publish') {
      setPublishPageMode('work');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    navigate('/publish');
  };
  $('closeUpload').onclick = tryCloseUpload;
  // 站长编辑里复制认领暗号：只给站长自己转发给作者用，复制失败就让人手动选中
  const accbCopy = $('adminClaimCodeCopy');
  if (accbCopy) accbCopy.onclick = async () => {
    const code = $('adminClaimCodeText').textContent.trim();
    if (!code) return;
    try { await navigator.clipboard.writeText(code); showToast('暗号已复制', undefined, 'ok'); }
    catch { showToast('复制失败，请手动选中暗号', undefined, 'err'); }
  };

  // 「删除这份草稿」：以前只有 2 份以上才在草稿选择层里能删，只有 1 份时没有任何出口
  // （关弹窗只会再存一遍）。这里补上：删服务端草稿 + 连图片文件一起删 + 表单和角标一起归零。
  const draftDiscardBtn = $('draftDiscard');
  if (draftDiscardBtn) draftDiscardBtn.onclick = async () => {
    if (!draftId) return;
    if (!confirm('删除这份草稿？里面的图片也会一起删掉，不能恢复。')) return;
    draftDiscardBtn.disabled = true;
    // 先把还在飞的自动保存等完：否则它可能在删除之后才写回，
    // 服务端发现 draftId 不存在就会当成「新草稿」凭空复活一份。
    clearTimeout(draftTimer);
    draftAgain = false;
    for (let i = 0; i < 40 && draftBusy; i++) await new Promise(r => setTimeout(r, 80));
    try {
      const id = draftId;
      const r = await fetch('/api/drafts/' + encodeURIComponent(id), { method: 'DELETE' });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || '删除失败'); }
      draftId = null;
      clearDraft();              // 匿名的浏览器本地草稿也一起清掉，别留个幽灵
      resetUploadForm();         // 表单归零，顺便把本按钮收起来
      closeSubmissionForm();
      showToast('草稿已删除', undefined, 'ok');
      refreshDraftHint();        // 右上角角标跟着减
    } catch (err) {
      showToast(err.message, undefined, 'err');
    } finally {
      draftDiscardBtn.disabled = false;
    }
  };
  // 草稿条上的「删除」：和底部「删除这份草稿」同一个动作，只是入口提到草稿条——
  // 底部按钮在长表单最下面，很多作者滚不到、根本不知道能删。草稿条只在 draftId
  // 有值时显示，所以直接触发底部按钮即可（确认、连图片一起删、角标归零都在那边）。
  const draftBarDel = $('draftBarDel');
  if (draftBarDel && draftDiscardBtn) draftBarDel.onclick = () => draftDiscardBtn.click();

  // 「再开一份」：手上这件还在筹划，另外再开一件，不能靠先删掉旧草稿腾位置。
  // 顺序很重要——先把当前这份存稳，再断开 draftId；直接 resetUploadForm 会把没落盘的改动丢掉。
  const draftNewBtn = $('draftNewBtn');
  if (draftNewBtn) draftNewBtn.onclick = async () => {
    if (!draftId) return;
    if (draftHint >= draftMax) {
      showToast(`草稿最多存 ${draftMax} 份，先在草稿箱里删掉一份`, 4500, 'err');
      return;
    }
    draftNewBtn.disabled = true;
    clearTimeout(draftTimer);
    draftAgain = false;
    for (let i = 0; i < 40 && draftBusy; i++) await new Promise(r => setTimeout(r, 80));
    try {
      if (uploadDirty()) {
        // 存不上就别开新的：否则旧草稿停在上次的内容，这次填的就白填了
        const ok = await syncDraft();
        if (!ok) { showToast('这份草稿还没存上，检查网络后再试', 4500, 'err'); return; }
      }
      draftId = null;
      resetUploadForm();      // draftId 已归零，草稿条一起收起来
      showToast('已开一份新的；刚才那份还在草稿箱里，下次点「＋ 提交作品」能选它', 4500, 'ok');
      if (form.wname) form.wname.focus();
    } finally {
      draftNewBtn.disabled = false;
    }
  };
  bindMaskClose(uploadModal, tryCloseUpload);

  // ---- 卡片实时预览（2026-11-27）----
  // 复用首页那一份 cardHtml，不另写一套简化卡：作者看到的就是提交后别人看到的样子。
  // 只把「可点的东西」摘掉（opts.preview：没有跳转链接和 hover 动作），其余角标/两行标题/分类全同源。
  // 更新走签名去重：输入事件即时刷，另外挂一个轻量轮询兜住「点选分类、换封面」这类 JS 改值。
  const previewBox = $('cardLivePreviewBody');
  const PREVIEW_BLANK = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#f2f0f8"/><text x="400" y="310" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#9a94b5">第一张作品图就是封面</text></svg>');
  let previewSig = '';
  let previewCoverShown = null;
  function updateCardLivePreview(force) {
    if (!previewBox) return;
    const name = String((form.wname && form.wname.value) || '').trim();
    const tag = String((form.wtag && form.wtag.value) || '').trim();
    const intro = String((form.prompt && form.prompt.value) || '').replace(/[#*`>\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    const first = galleryItems[0];
    const cover = first ? (first.kind === 'old' ? first.url : first.src) : (coverUrl || PREVIEW_BLANK);
    const cats = selectedCats();
    const sign = (form.author && form.author.value || '').trim();
    const stage = (form.querySelector('input[name="stage"]:checked') || {}).value || 'live';
    const pc = paidChoice();
    const vals = [name, tag, intro.slice(0, 30), cover, selectedTypes().join(','), cats.join(','),
      sign, state.user ? (state.user.nickname || state.user.username) : '', stage,
      form.progress ? form.progress.value : '', kwList.join(','), pc.paid, pc.paidModel];
    const sig = JSON.stringify(vals);
    if (sig === previewSig && !force) return;
    previewSig = sig;
    const w = {
      id: 'preview', title: [name, tag].filter(Boolean).join(' '), titleName: name, titleTag: tag,
      cardDesc: intro.slice(0, 30), thumb: cover, types: selectedTypes(),
      category: cats[0] || '其他', keywords: kwList,
      authorName: state.user ? (state.user.nickname || state.user.username) : (sign || '匿名'),
      anonymous: !state.user && !sign, createdAt: new Date().toISOString(),
      stage, progress: form.progress ? Number(form.progress.value) : 0,
      openSource: !!((form.querySelector('input[name="openSource"]:checked') || {}).value === '1'),
      paid: pc.paid, paidModel: pc.paidModel,
      lampPrice: form.lampPrice ? form.lampPrice.value : ''
    };
    // 2026-12-16 输入一个字就整卡重画会把封面 <img> 也重建，正在解码时封面就闪灰；
    // 封面没变就把上一张已加载好的 img 节点直接搬进新卡，文字照旧实时刷。
    let keepCoverImg = null;
    if (cover === previewCoverShown) {
      const oldImg = previewBox.querySelector('.card-img');
      if (oldImg && oldImg.complete && oldImg.naturalWidth > 0) keepCoverImg = oldImg;
    }
    previewBox.innerHTML = cardHtml(w, { preview: true });
    previewCoverShown = cover;
    if (keepCoverImg) {
      const freshImg = previewBox.querySelector('.card-img');
      if (freshImg) {
        freshImg.replaceWith(keepCoverImg);
        const wrap = keepCoverImg.closest('.card-img-wrap');
        if (wrap) wrap.classList.add('img-ld');
      }
    }
  }
  if (previewBox) {
    form.addEventListener('input', () => updateCardLivePreview());
    form.addEventListener('change', () => updateCardLivePreview());
    // 弹窗打开时立刻画一次，关掉就停：避免后台页面白轮询
    // 整页态 display 是 block，也算「表单开着」，预览卡要继续跟着填的内容更新（11-30）
    setInterval(() => { if (uploadModal && uploadModal.style.display !== 'none') updateCardLivePreview(); }, 350);
    // 窄屏单栏：预览默认收起，别把整张卡顶在表单前面，想看时点开即可（内容一直在同步）
    const previewDetails = $('cardLivePreview');
    if (previewDetails && window.innerWidth <= 1000) previewDetails.open = false;
  }
  // 扫码登录不重置表单，署名和预览得单独跟着登录态走一遍
  refreshUploadAfterAuth = () => {
    const af = $('authorField');
    if (af) af.style.display = state.user ? 'none' : 'block';
    // 2026-12-11：新投稿表单顶部的作者署名已去掉，扫码登录这里也别再把它带回来。
    const fh = $('formHint');
    if (fh) {
      fh.textContent = '';
      fh.style.display = 'none';
    }
    updateCardLivePreview(true);
  };

  // 投稿指南页的 CTA：复用「＋ 提交作品」的完整打开逻辑（草稿恢复等）
  const howtoCta = $('howtoCta');
  if (howtoCta) howtoCta.onclick = () => $('openUpload').click();

  // 发布产品独立页的左栏步骤（11-30）：点一下滚到对应锚点，滚动时高亮当前那步。
  // 弹窗态 .pub-step-nav 被 CSS 藏了，这段绑定留着没副作用。
  const pubStepNav = document.querySelector('.pub-step-nav');
  if (pubStepNav) {
    const stepBtns = Array.from(pubStepNav.querySelectorAll('[data-pub-step]'));
    const markStep = btn => stepBtns.forEach(b => b.classList.toggle('active', b === btn));
    // 12-07：点步骤时的平滑滚动期间先别让 scroll 监听抢高亮，否则「点第 3 步」会先亮第 1 步、
    // 滚完再跳回第 3 步，看着就是 tab 在抖。滚动结束（或兜底 1.2s）后恢复跟随用户滚动。
    let navScrolling = false;
    let navScrollTimer = 0;
    const endNavScroll = () => {
      if (!navScrolling) return;
      navScrolling = false;
      clearTimeout(navScrollTimer);
      window.removeEventListener('scrollend', endNavScroll);
    };
    stepBtns.forEach(btn => {
      btn.onclick = () => {
        const anchor = $(btn.dataset.pubStep);
        if (!anchor) return;
        markStep(btn);
        endNavScroll();
        navScrolling = true;
        window.addEventListener('scrollend', endNavScroll, { once: true });
        navScrollTimer = setTimeout(endNavScroll, 1200);
        anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
    const syncPubStep = () => {
      if (!document.body.classList.contains('publish-page-mode') || navScrolling) return;
      let current = stepBtns[0];
      stepBtns.forEach(btn => {
        const el = $(btn.dataset.pubStep);
        if (el && el.getBoundingClientRect().top <= 150) current = btn;
      });
      markStep(current);
    };
    window.addEventListener('scroll', syncPubStep, { passive: true });
    syncPubStep();
  }

  // 顶部上架提示：关掉就写本地，下次进发布页不再弹
  const pubLaunchTip = $('pubLaunchTip');
  const pubLaunchTipClose = $('pubLaunchTipClose');
  if (pubLaunchTip && pubLaunchTipClose) {
    let tipOff = false;
    try { tipOff = localStorage.getItem('pubLaunchTipOff') === '1'; } catch {}
    if (tipOff) pubLaunchTip.hidden = true;
    pubLaunchTipClose.onclick = () => {
      pubLaunchTip.hidden = true;
      try { localStorage.setItem('pubLaunchTipOff', '1'); } catch {}
    };
  }

  // 底部操作条：按钮只转发到表单里已有的动作，不另写一套草稿/提交逻辑
  const pubDraftBtn = $('pubDraftBtn');
  if (pubDraftBtn) pubDraftBtn.onclick = () => {
    Promise.resolve(saveUploadDraft()).then(() => showToast('草稿已保存', undefined, 'ok'));
  };
  const pubPreviewBtn = $('pubPreviewBtn');
  if (pubPreviewBtn) pubPreviewBtn.onclick = () => {
    const pv = $('cardLivePreview');
    if (!pv) return;
    pv.open = true;
    pv.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const pubSubmitBtn = $('pubSubmitBtn');
  if (pubSubmitBtn) pubSubmitBtn.onclick = () => { const b = $('submitBtn'); if (b) b.click(); };

  // 发布进度（12-01 发布页样式改版）：顶部「x% 已填写」+ 底部操作条「还差 N 项必填」。
  // 口径对齐提交校验的主项：封面图 / 形态 / 名字 / 一句话 / 分类 / 网站地址（还在做时免）/ 承诺勾选。
  // 只在 /publish 整页态刷新；弹窗态这两个元素被 CSS 藏着，空转无副作用。
  const pubProgressRoot = $('pubProgress');
  if (pubProgressRoot) {
    const pubItems = ['cover', 'types', 'name', 'tag', 'cats', 'link', 'agree'];
    const pubItemDone = k => {
      const f = $('uploadForm');
      if (!f) return true;
      switch (k) {
        case 'cover': { const gp = $('galleryPreviews'); return !!(gp && gp.children.length > 0); }
        case 'types': return !!f.querySelector('input[name="types"]:checked');
        case 'name':  return !!(f.wname && f.wname.value.trim());
        case 'tag':   return !!(f.wtag && f.wtag.value.trim());
        case 'cats':  return !!f.querySelector('input[name="cats"]:checked');
        // 网站地址只在「已经上线」状态必填（等审核/还在做免填），口径与提交校验一致
        case 'link': {
          const st = f.querySelector('input[name="stage"]:checked');
          if (st && st.value !== 'live') return true;
          const box = $('linkInputs');
          const inp = box && box.querySelector('input');
          return !!(inp && inp.value.trim());
        }
        case 'agree': return !!(f.agreeRules && f.agreeRules.checked);
      }
      return true;
    };
    const pubProgressTxt = $('pubProgressTxt');
    const pubProgressFill = $('pubProgressFill');
    const pubBarStatus = $('pubBarStatus');
    // 左栏清单的步骤打勾（12-01 站长要求）：没填完显示编号，这张卡必填项都齐了就换 ✓。
    // 12-07 换序：①形态+名字+一句话+分类 ②封面图 ③网站地址（live 态才必填） ④承诺勾选
    const pubStepKeys = {
      pubStepName: ['types', 'name', 'tag', 'cats'],
      pubStepCover: ['cover'],
      pubStepIntro: ['link'],
      pubStepMore: ['agree'],
    };
    const pubStepBtns = Array.from(document.querySelectorAll('.pub-step-nav [data-pub-step]'))
      .map(btn => ({ btn, num: btn.querySelector('.pub-step-num'), keys: pubStepKeys[btn.dataset.pubStep] || [] }));
    pubStepBtns.forEach(s => { if (s.num) s.num.dataset.no = s.num.textContent; });
    const updatePubProgress = () => {
      if (!document.body.classList.contains('publish-page-mode')) return;
      const done = pubItems.filter(pubItemDone).length;
      const pct = Math.round(done / pubItems.length * 100);
      if (pubProgressTxt) pubProgressTxt.textContent = pct + '% 已填写';
      if (pubProgressFill) pubProgressFill.style.width = pct + '%';
      pubStepBtns.forEach(s => {
        if (!s.num) return;
        const ok = s.keys.length > 0 && s.keys.every(pubItemDone);
        s.num.textContent = ok ? '✓' : (s.num.dataset.no || '');
        s.btn.classList.toggle('done', ok);
      });
      if (pubBarStatus) {
        const left = pubItems.length - done;
        if (left === 0 && pubNeedVerify) {
          // 必填都齐了但手机号还没核验：别再说「可以发布」，否则用户点了才被拦，体验像出错
          pubBarStatus.innerHTML = '<i class="pub-bar-dot is-warn">!</i><b class="pub-bar-warn">还差一步：先完成手机号核验</b>';
        } else {
          pubBarStatus.innerHTML = left === 0
            ? '<b class="pub-bar-ok">✓ 必填都齐了，可以发布</b>'
            : `<i class="pub-bar-dot">${left}</i>还差 ${left} 项必填`;
        }
      }
    };
    const pubForm = $('uploadForm');
    if (pubForm) {
      // capture 阶段监听：图库/选择器改动不冒泡也能逮到
      pubForm.addEventListener('input', updatePubProgress, true);
      pubForm.addEventListener('change', updatePubProgress, true);
    }
    const pubGallery = $('galleryPreviews');
    if (pubGallery && window.MutationObserver) {
      new MutationObserver(updatePubProgress).observe(pubGallery, { childList: true });
    }
    refreshPubProgress = updatePubProgress;
    updatePubProgress();
  }

  // 「第一次投稿？」提示条：点「不再提示」后写 localStorage，下次打开弹窗不再显示
  const howtoHint = $('howtoHint');
  if (howtoHint) {
    let hintDismissed = false;
    try { hintDismissed = localStorage.getItem('howtoHintDismissed') === '1'; } catch {}
    if (hintDismissed) howtoHint.style.display = 'none';
    const howtoHintClose = $('howtoHintClose');
    if (howtoHintClose) howtoHintClose.onclick = () => {
      howtoHint.style.display = 'none';
      try { localStorage.setItem('howtoHintDismissed', '1'); } catch {}
    };
  }

  $('typePicker').addEventListener('change', e => {
    if (e.target.name !== 'types') return;
    // 一个都不选不拦，提交时才提示「至少选择一种」
    applyTypeFields();
  });

  // 「＋ 新形态」起名输入框：回车确认后创建（已存在直接勾上）
  const newTypeInput = $('newTypeInput');
  newTypeInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); confirmNewType(); }
  });
  newTypeInput.addEventListener('blur', () => { if (!newTypeInput.value.trim()) newTypeInput.style.display = 'none'; });
  async function confirmNewType() {
    const name = newTypeInput.value.trim();
    if (!name) { newTypeInput.style.display = 'none'; return true; }
    try {
      const r = await fetch('/api/types', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        if (err.error !== '该形态已存在') { showToast(err.error || '新增形态失败', undefined, 'err'); return false; }
      }
      await loadTypeMeta(); // 重新拉形态列表并渲染胶囊（已勾选状态保留）
      const box = [...form.querySelectorAll('input[name="types"]')].find(i => i.value === name);
      if (box) {
        box.checked = true;
        newTypeInput.style.display = 'none';
        newTypeInput.value = '';
        showToast(`已新增形态「${name}」`, undefined, 'ok');
      } else {
        showToast('形态已存在，请直接在列表里勾选');
      }
      applyTypeFields();
      return true;
    } catch { showToast('新增形态失败', undefined, 'err'); return false; }
  }

  // form.image 是隐藏输入：由 syncCoverFromGallery 自动填第一张作品图，不再有手动 change 入口
  form.qrcode.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    qrCleared = false;
    $('qrPreviewImg').src = URL.createObjectURL(file);
    $('qrPreviewBox').style.display = 'block';
    inspectQr(file);   // 本地体检：这图里到底有没有码
  });
  // 作品图标（选填）：选了就预览，跟二维码同一套（不做体检，图标不看内容）
  // 2026-12-26：自动抓到的图标走这里时 favSettingAuto=true（不算作者手动选，不关自动换新）；
  // 作者自己选 / 粘的图标 → favManual=true，之后不再被自动抓取覆盖，手动区收起只露预览。
  if (form.favicon) form.favicon.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    favCleared = false;
    $('favPreviewImg').src = URL.createObjectURL(file);
    if (!favSettingAuto) {
      favManual = true;
      favAutoOwned = false;
      setFavStatus('已选好作品图标；点右上角 ✕ 删掉可重选', 'ok');
    }
    setFavState('ok');
  });
  // 实况图视频（选填）：格式 / 体积 / 时长前端先把关，不合格就退回原状态并说清原因；
  // 通过就立刻循环预览（静音），选中的原文件在提交 / 存草稿时原样上传
  if (form.liveVideo) form.liveVideo.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) { liveRevokePick(); liveSyncPreview(); return; }
    const extOk = LIVE_EXT_RE.test(file.name || '');
    const mimeOk = LIVE_MIME_RE.test(file.type || '');
    if (!extOk && !mimeOk) {
      liveStatus('只支持 mp4 / webm 格式的视频，换一个文件试试', 'err');
      showToast('实况视频只支持 mp4 / webm', undefined, 'err');
      form.liveVideo.value = '';
      liveRevokePick();
      liveSyncPreview();
      return;
    }
    if (file.size > LIVE_MAX_MB * 1024 * 1024) {
      const mb = (file.size / 1048576).toFixed(1);
      liveStatus(`视频 ${mb}MB 太大了，压到 10MB 以内最好（最多 ${LIVE_MAX_MB}MB）`, 'err');
      showToast('实况视频不能超过 ' + LIVE_MAX_MB + 'MB', undefined, 'err');
      form.liveVideo.value = '';
      liveRevokePick();
      liveSyncPreview();
      return;
    }
    liveRevokePick();
    liveCleared = false;
    livePickUrl = URL.createObjectURL(file);
    livePickName = file.name || 'live.mp4';
    liveShowPreview(livePickUrl);
    const sizeTxt = file.size < 1048576
      ? (file.size / 1024).toFixed(0) + 'KB'
      : (file.size / 1048576).toFixed(1) + 'MB';
    liveStatus(`已选择：${livePickName} · ${sizeTxt}，保存时随作品一起上传`, 'ok');
    // 元数据到了再看时长：偏长只提醒不拦截（剪短加载更快）
    const pv = $('liveVideoPreview');
    if (pv) pv.addEventListener('loadedmetadata', function onMeta() {
      pv.removeEventListener('loadedmetadata', onMeta);
      const dur = pv.duration;
      if (!isFinite(dur) || dur <= 0) return;
      if (dur > 8) {
        liveStatus(`${livePickName} 时长 ${dur.toFixed(1)} 秒偏长，剪到 3 秒左右、10MB 以内手机上加载更快`, 'err');
        showToast(`实况视频 ${dur.toFixed(1)} 秒有点长，建议 3 秒左右`, undefined, 'info');
      } else {
        liveStatus(`已选择：${livePickName} · ${dur.toFixed(1)} 秒 · ${sizeTxt}，保存时随作品一起上传`, 'ok');
      }
    });
  });
  // 实况视频点 ✕：新选的或服务端已有的都清掉；提交 / 存草稿时带 removeLiveVideo 让服务端删文件
  if ($('liveVideoClear')) $('liveVideoClear').onclick = e => {
    e.preventDefault();
    const had = !!(form.liveVideo && form.liveVideo.files.length) || !!liveUrl;
    liveRevokePick();
    if (form.liveVideo) form.liveVideo.value = '';
    liveUrl = '';
    liveCleared = true;
    liveHidePreview();
    liveStatus('');
    if (had) { showToast('已删除实况视频', undefined, 'ok'); scheduleDraftSave(300); }
  };
  form.images.addEventListener('change', e => {
    for (const f of e.target.files) {
      if (galleryItems.length >= MAX_GALLERY_ITEMS) { showToast(`作品图片最多 ${MAX_GALLERY_ITEMS} 张`, undefined, 'err'); break; }
      addGalleryFile(f);
    }
    e.target.value = ''; // 允许再次选择时重复追加
  });

  // 鼠标移到某个上传区、或点它一下，即把它设为粘贴目标（触屏没有 hover，靠点击/聚焦）
  document.querySelectorAll('[data-paste]').forEach(dz => {
    const pick = () => setPasteTarget(dz.dataset.paste);
    dz.addEventListener('mouseenter', pick);
    dz.addEventListener('pointerdown', pick);
    dz.addEventListener('focusin', pick);
  });

  // 点在别处（比如去填标题）就把粘贴目标收回作品图片列表：
  // 否则「刚才 hover 过码区」会让之后粘进来的截图默默覆盖二维码
  document.addEventListener('pointerdown', e => {
    if (e.target && e.target.closest && e.target.closest('[data-paste]')) return;
    if (pasteTarget !== 'images') setPasteTarget('images');
  }, true);

  // 全局 Ctrl+V：投稿弹窗打开时，粘贴图片自动填入当前目标
  document.addEventListener('paste', e => {
    if (uploadModal.style.display === 'none') return;
    const ae = document.activeElement;
    // 正在输入框里粘文字时不拦截
    if (ae && /^(INPUT|TEXTAREA)$/.test(ae.tagName) && ae.type !== 'file'
        && e.clipboardData && e.clipboardData.getData('text')) return;
    const file = clipboardImage(e.clipboardData);
    if (!file) return;
    e.preventDefault();
    applyPastedImage(pasteTarget, file);
  });

  // 图标区 Ctrl+C：把当前作品图标（本地选的 / 已存服务端的）复制成 PNG 到系统剪贴板。
  // 只在鼠标停在图标区或焦点在图标区内时接管，别抢走正文里正常的文字复制。
  let favKeyActive = false;
  const favField = $('faviconField');
  if (favField) {
    favField.addEventListener('mouseenter', () => { favKeyActive = true; });
    favField.addEventListener('mouseleave', () => { favKeyActive = false; });
    favField.addEventListener('focusin', () => { favKeyActive = true; });
    favField.addEventListener('focusout', e => {
      if (!favField.contains(e.relatedTarget)) favKeyActive = false;
    });
  }
  const favBlobForCopy = async () => {
    const file = form.favicon && form.favicon.files[0];
    if (file && /^image\//.test(file.type || '')) return resizeImage(file, 256, 0.92, 'image/png');
    if (favUrl) {
      const r = await fetch(favUrl);
      if (!r.ok) throw new Error('已存的图标取不出来');
      const blob = await r.blob();
      const f = new File([blob], 'favicon.png', { type: blob.type || 'image/png' });
      return resizeImage(f, 256, 0.92, 'image/png');
    }
    return null;
  };
  document.addEventListener('keydown', async e => {
    if (!(e.ctrlKey || e.metaKey) || String(e.key || '').toLowerCase() !== 'c') return;
    if (uploadModal.style.display === 'none') return;
    const t = e.target;
    if (t && /^(INPUT|TEXTAREA)$/.test(t.tagName || '')) return;
    const inField = !!(favField && t && favField.contains && favField.contains(t));
    if (!favKeyActive && !inField) return;
    e.preventDefault();
    try {
      const png = await favBlobForCopy();
      if (!png) { showToast('还没有图标可复制', undefined, 'err'); return; }
      if (!navigator.clipboard || !window.ClipboardItem) throw new Error('当前浏览器不支持复制图片');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      showToast('图标已复制，可在图标区按 Ctrl+V 粘贴', undefined, 'ok');
    } catch (err) {
      showToast((err && err.message) || '复制图标失败', undefined, 'err');
    }
  });

  // ---- 发布时机弹窗（2026-12-07，Product Hunt 式）----
  // 内容填完点提交后才弹：选「立即」或挑个日期定时（最多 14 天内，显示每天几件待发）。
  // 表单里的 publishTimeFields 保留作状态存储（不显示），提交决策改由这个弹窗统一给。
  let timingResolve = null;
  let timingSelectedDay = '';      // 选中的日期 key（本地 YYYY-MM-DD）
  let timingCounts = {};           // /api/scheduled-counts 的日期→数量
  let timingBound = false;
  let timingBusy = false;
  // 时段胶囊（2026-12-07）：按线上近 7 个完整自然日的分时 PV 列常用点，峰值档标「高峰」。
  // 11 点 834 次（10.2%）最高，20 点只有 342 次（4.2%），所以默认不再是晚上 8 点。
  const TIMING_DEFAULT_TIME = '11:00';
  const TIMING_TIME_OPTIONS = [
    { t: '00:00', peak: false }, { t: '08:00', peak: false }, { t: '10:00', peak: false },
    { t: '11:00', peak: true }, { t: '14:00', peak: true }, { t: '15:00', peak: true },
    { t: '16:00', peak: true }, { t: '17:00', peak: true },
    { t: '20:00', peak: false }, { t: '22:00', peak: false }
  ];

  function localDayKey(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  // 生成从今天起 14 天的日期盘。今天若已过所选时间会由确认时的 5 分钟校验挡住。
  function renderTimingDays() {
    const box = $('timingDays');
    if (!box) return;
    const wk = ['日', '一', '二', '三', '四', '五', '六'];
    let html = '';
    for (let i = 0; i < 14; i++) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + i);
      const key = localDayKey(d);
      const n = Number(timingCounts[key] || 0);
      const label = i === 0 ? '今天' : i === 1 ? '明天' : (`${d.getMonth() + 1}/${d.getDate()} 周${wk[d.getDay()]}`);
      html += `<button type="button" class="timing-day${timingSelectedDay === key ? ' on' : ''}" data-day="${key}" aria-pressed="${timingSelectedDay === key ? 'true' : 'false'}">`
        + `<span class="td-w">${label}</span>`
        + `<span class="td-d">${d.getMonth() + 1}/${d.getDate()}</span>`
        + `<span class="td-n${n ? ' busy' : ''}">${n ? n + ' 件待发' : '暂无'}</span>`
        + `</button>`;
    }
    box.innerHTML = html;
  }
  // 时段胶囊：点一下写进时间框；手框输入也会反过来同步胶囊的选中态
  function renderTimingTimeChips() {
    const box = $('timingTimeChips');
    if (!box) return;
    const cur = (($('timingTime') || {}).value || '').slice(0, 5);
    box.innerHTML = TIMING_TIME_OPTIONS.map(o =>
      `<button type="button" class="timing-time-chip${cur === o.t ? ' on' : ''}" data-time="${o.t}" aria-pressed="${cur === o.t ? 'true' : 'false'}">${o.t}${o.peak ? '<span class="tt-peak">高峰</span>' : ''}</button>`
    ).join('');
  }
  function setTimingMode(mode) {
    const m = $('publishTimingModal');
    if (!m) return;
    const r = m.querySelector(`input[name="timingMode"][value="${mode}"]`);
    if (r) r.checked = true;
    const box = $('timingSchedBox');
    if (box) box.style.display = mode === 'scheduled' ? 'block' : 'none';
  }
  function closeTiming(result) {
    const m = $('publishTimingModal');
    if (m) hideModal(m);
    const r = timingResolve;
    timingResolve = null;
    if (r) r(result);
  }
  function bindTiming() {
    if (timingBound) return;
    const m = $('publishTimingModal');
    if (!m) return;
    timingBound = true;
    m.querySelectorAll('input[name="timingMode"]').forEach(r => {
      r.addEventListener('change', () => setTimingMode(r.value));
    });
    const box = $('timingDays');
    if (box) box.addEventListener('click', e => {
      const b = e.target.closest('.timing-day');
      if (!b) return;
      timingSelectedDay = b.dataset.day;
      box.querySelectorAll('.timing-day').forEach(x => {
        const on = x === b;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
    const chipBox = $('timingTimeChips');
    if (chipBox) chipBox.addEventListener('click', e => {
      const b = e.target.closest('.timing-time-chip');
      if (!b) return;
      const ti = $('timingTime');
      if (ti) ti.value = b.dataset.time;
      chipBox.querySelectorAll('.timing-time-chip').forEach(x => {
        const on = x === b;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
    const timeInput = $('timingTime');
    if (timeInput) timeInput.addEventListener('input', renderTimingTimeChips);
    $('timingCancel').onclick = () => closeTiming(null);
    $('timingClose').onclick = () => closeTiming(null);
    $('timingConfirm').onclick = () => {
      if (timingBusy) return;
      const picked = m.querySelector('input[name="timingMode"]:checked');
      const mode = picked ? picked.value : 'now';
      if (mode === 'now') { closeTiming({ mode: 'now', iso: '' }); return; }
      if (!timingSelectedDay) { showToast('先挑一天上架时间', undefined, 'err'); return; }
      const tv = ($('timingTime') || {}).value || TIMING_DEFAULT_TIME;
      const t = Date.parse(`${timingSelectedDay}T${tv}`);
      if (!Number.isFinite(t)) { showToast('上架时间格式不对', undefined, 'err'); return; }
      if (t < Date.now() + 5 * 60e3) { showToast('上架时间至少要晚于现在 5 分钟', undefined, 'err'); return; }
      if (t > Date.now() + 14 * 86400e3) { showToast('最多只能定时到 14 天后发布', undefined, 'err'); return; }
      closeTiming({ mode: 'scheduled', iso: new Date(t).toISOString() });
    };
    bindMaskClose(m, () => closeTiming(null));
  }
  // 返回 Promise：{mode:'now'|'scheduled', iso} 或 null（用户取消）
  // editScheduledIso：编辑未到点的定时作品时传入，预选定时并回填那天
  function askPublishTiming(editScheduledIso) {
    return new Promise(resolve => {
      const m = $('publishTimingModal');
      if (!m) { resolve({ mode: 'now', iso: '' }); return; }  // 弹窗缺失兜底：立即发布
      timingResolve = resolve;
      timingSelectedDay = '';
      timingCounts = {};
      timingBusy = false;
      bindTiming();
      const state = $('timingLoadState');
      if (state) state.textContent = '正在看哪天较空…';
      setTimingMode(editScheduledIso ? 'scheduled' : 'now');
      if (editScheduledIso) {
        const d = new Date(Date.parse(editScheduledIso));
        if (Number.isFinite(d.getTime())) {
          timingSelectedDay = localDayKey(d);
          const p = n => String(n).padStart(2, '0');
          const ti = $('timingTime');
          if (ti) ti.value = `${p(d.getHours())}:${p(d.getMinutes())}`;
        }
      } else {
        const ti = $('timingTime');
        if (ti) ti.value = TIMING_DEFAULT_TIME;
      }
      renderTimingTimeChips();
      renderTimingDays();
      showModal(m);
      // 拉当天待发数：失败也不挡发布，只是没有「几件待发」提示
      fetch('/api/scheduled-counts').then(r => r.ok ? r.json() : {}).then(d => {
        if (!timingResolve) return;   // 弹窗已关，别再动
        timingCounts = (d && d.counts) || {};
        renderTimingDays();
        if (state) state.textContent = '数字是那天已排队的作品数';
      }).catch(() => {
        if (state) state.textContent = '暂时看不到排期，不影响发布';
      });
    });
  }
  // 2026-12-08：详情页「改时间」复用这一份弹窗（传入当前 publishAt 预选定时并回填），
  // 把句柄挂到 window，避免详情页再复制一套日期盘 / 5 分钟与 14 天校验逻辑。
  window.askPublishTiming = askPublishTiming;

  // 防重入：核验成功后的 requestSubmit、用户连点，都可能在上一次 submit 还没跑完时再进一次。
  // 尤其这段里有多个 await（草稿、分类、核验、压缩），只靠 btn.disabled 拦不住。
  let workSubmitting = false;

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (workSubmitting) return;
    workSubmitting = true;
    try {

    // 先把还在飞的草稿保存等完：否则它可能在作品创建成功之后才写回，
    // 服务端发现草稿已被转正删除，就会当成「新草稿」凭空复活一份。
    clearTimeout(draftTimer);
    draftAgain = false;
    for (let i = 0; i < 40 && draftBusy; i++) await new Promise(r => setTimeout(r, 80));

    // 基础必填（表单已加 novalidate，统一用中文提示，避免浏览器默认气泡）
    if (!(form.wname.value || '').trim()) {
      showToast('请填写作品名字', undefined, 'err');
      form.wname.focus();
      return;
    }
    // 一句话介绍必填：卡片/榜单上就靠它说清作品是干嘛的，缺了读者点不进来。
    // 编辑老作品时标题可能拆不出介绍，不卡（否则改个链接都存不了）。
    if (!editId && !(form.wtag.value || '').trim()) {
      showToast('再写一句话介绍：它帮谁做什么，20 字以内', undefined, 'err');
      form.wtag.focus();
      return;
    }

    // 「其他」填了具体名字：先创建成新形态并替换勾选，再走下面的校验
    if ($('newTypeInput').style.display !== 'none' && $('newTypeInput').value.trim()) {
      const ok = await confirmNewType();
      if (!ok) return;
    }

    // 形态必选校验：编辑过程中可以清空，提交时必须至少勾一个
    const pickedTypes = selectedTypes();
    if (!pickedTypes.length) {
      showToast('请至少选择一种作品形态', undefined, 'err');
      $('typePicker').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    // 形态必填校验：只有网站需要链接，小程序需要二维码
    // 「还在做」的预告没有链接和二维码，改成要求一句进度说明（至少 8 字）
    const submitStage = currentStage();
    const curTypes = pickedTypes;
    if (submitStage === 'wip') {
      const note = form.prompt.value.trim();
      if (note.length < 8) {
        showToast('请写一句进度说明（至少 8 个字）：做到哪一步了', undefined, 'err');
        form.prompt.focus();
        $('wipFields').scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
    } else {
      // 作品介绍至少 80 字（2026-12-24）：低于 80 字的「薄页」不进收录、读者也看不明白。
      // 新投稿一律要求；编辑老作品只在「这次动过介绍」时才卡，免得老薄页改个链接都存不了。
      const introVal = String(form.prompt.value || '');
      const introLen = introPlainLen(introVal);
      if (introLen < 80 && !(editId && introVal.trim() === editOrigPrompt.trim())) {
        showToast(`作品介绍至少 80 字（现在 ${introLen} 字）：写清做什么、给谁用、怎么体验；写不够就点下面「AI 润色」`, 5000, 'err');
        form.prompt.focus();
        const mdBox = $('mdEditor');
        if (mdBox) mdBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      if (LINK_REQUIRED_TYPES.some(t => curTypes.indexOf(t) !== -1)) {
        const webInput = form.querySelector('input[data-ltype="Web"]');
        if (!webInput || !webInput.value.trim()) {
          showToast(submitStage === 'reviewing' ? '等上架审核也要填链接：审核通过后别人从这里打开' : '形态含「网站」，请填写网站地址', undefined, 'err');
          if (webInput) webInput.focus();
          return;
        }
      }
      if (curTypes.indexOf('小程序') !== -1) {
        const hasQr = form.qrcode.files.length > 0 ||
          (!qrCleared && $('qrPreviewBox').style.display !== 'none');
        if (!hasQr) {
          // 删掉了码又留着「小程序」形态：这不是 bug，是「小程序作品不能没有码」。
          // 把两条出路说清楚，别让人以为删不掉、也别反复点 ✕ 试。
          showToast(qrCleared
            ? '「小程序」形态必须有一张码：直接上传新的把旧的换掉；确实不要二维码，就先把形态里的「小程序」去掉'
            : '形态含「小程序」，请上传小程序码 / 二维码', 4200, 'err');
          $('qrDrop').scrollIntoView({ block: 'center', behavior: 'smooth' });
          return;
        }
      }
    }

    // 标注开源：源码仓库地址必填，且必须是开源代码托管站的页面
    if (((form.querySelector('input[name="openSource"]:checked') || {}).value || '') === '1' &&
        !form.repo.value.trim()) {
      showToast('标注开源请填写源码仓库地址', undefined, 'err');
      form.repo.focus();
      $('repoField').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (!repoValueOk(form.repo.value)) {
      showToast('源码仓库地址只能是 GitHub / Gitee / GitLab 等开源代码托管站的页面', undefined, 'err');
      refreshRepoHint();
      form.repo.focus();
      $('repoField').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    // 应用分类：至少选 1 个，最多 3 个
    const selCats = selectedCats();
    if (!selCats.length) {
      showToast('请至少选择一个应用分类', undefined, 'err');
      $('catPicker').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    // 封面：新建时必须有一张（编辑/草稿续填时保留已有的即可）。
    // 第一张作品图会自动当封面（加图时就塞进封面位了），列表为空才真的没有
    if (!editId && !galleryItems.length && !form.image.files.length && !coverUrl) {
      showToast('请上传作品图片：第一张将自动作为封面', undefined, 'err');
      $('galleryDrop').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    // 投稿承诺：每次提交都要重新确认（编辑改的也是内容，同样受规范约束）。
    // 勾选会随 FormData 一起发给服务端，作为「已同意」的留痕。
    if (!$('agreeRules').checked) {
      showToast('请先阅读并勾选投稿承诺', undefined, 'err');
      $('agreeRules').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    // 2026-12-09 作品必须署名：游客先填作者名，再选「注册免审直发」或「署名提交等审核」。
    if (!state.user && !editId) {
      const authorInput = form.author;
      const signature = authorInput ? authorInput.value.trim() : '';
      if (!signature || /^(匿名|anonymous)$/i.test(signature)) {
        showToast('请填写作品署名，不能使用「匿名」', undefined, 'err');
        if (authorInput) { authorInput.focus(); authorInput.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
        return;
      }
      const choice = await askSubmitChoice();
      if (choice === 'auth') {
        saveDraft();
        pendingPublish = true;
        openAuth('register', true);
        return;
      }
      if (choice !== 'anon') return; // 取消/关闭：留在表单继续改
    }

    // 实名核验：2026-12-12 起每一次投稿都先核验（取消「第一次放行」，验一次永久有效）。
    // 绑定成功后 requestSubmit 重走一遍提交：表单内容、图片、勾选都还在，
    // 校验会再过一遍；重入时 status.bound 已为 true，不会递归。
    // 2026-12-17 海外放宽：传 { works: true }，非大陆出口 IP 的账号改弹「海外投稿确认」，
    // 确认后照常往下提交（作品由服务端送智谱 AI 初审）；大陆出口照旧弹手机核验窗。
    if (state.user) {
      const formEl = e.target;
      const ok = await ensurePhoneVerified(() => {
        try { formEl.requestSubmit(); }
        catch { const b2 = $('submitBtn'); if (b2) b2.click(); }   // 旧浏览器不支持 requestSubmit 就模拟点击
      }, '投稿', { works: true });
      if (!ok) return;
    }

    // 发布时机弹窗（2026-12-07，Product Hunt 式）：内容全校验通过后才问「现在发还是约个时间」。
    // 只有「已上线」的作品才谈定时；编辑已上线的普通作品不弹（服务端不允许回退成定时），
    // 编辑未到点的定时作品弹窗会回填原来的日期，可改期或改回立即。
    // 取消（null）＝留在表单继续改，不提交。
    let timingResult = null;
    if (submitStage === 'live' && (!editId || editScheduledIso)) {
      timingResult = await askPublishTiming(editScheduledIso);
      if (!timingResult) return;
    }

    const btn = $('submitBtn');
    btn.disabled = true;
    btn.textContent = '提交中...';
    try {
      // 自定义分类：填了就先创建，再并入所选（服务器最多收 3 个）
      let cats = selCats.slice();
      if (newCatInput.style.display !== 'none') {
        const name = newCatInput.value.trim();
        if (name && !cats.includes(name)) {
          const r = await fetch('/api/categories', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
          });
          if (!r.ok) {
            const err = await r.json().catch(() => ({}));
            if (err.error !== '分类已存在') throw new Error(err.error || '新增分类失败');
          }
          await loadCategories();
          cats.push(name);
        }
        newCatInput.style.display = 'none';
        newCatInput.value = '';
      }
      if (cats.length > MAX_CATS) cats = cats.slice(0, MAX_CATS);

      // 客户端压缩 + 生成缩略图，避免上传原图过大
      const fd = new FormData(form);
      // 新建投稿不带更新说明（编辑态才有这一栏，留空就不推给关注者）
      if (!editId) fd.delete('updateNote');
      else if (typeof fd.get('updateNote') === 'string') fd.set('updateNote', fd.get('updateNote').trim().slice(0, 120));
      // 标题两框合一：名字 + 一句话介绍拼成一个 title 再上传（上面必填校验已保证名字非空）。
      // wname / wtag 照原样一起传：服务端把拆分单独存下来，卡片直接分两行，
      // 不用再回头猜「日影 mac活动追踪器-31天免试用」这类英文开头的介绍该从哪儿断。
      fd.set('title', workTitleVal());
      // 收费选项是单选框（paid=lamp/1/空），服务端要的是 paid + paidModel 两字段，这里转一次
      const paidPick = paidChoice();
      fd.set('paid', paidPick.paid);
      fd.set('paidModel', paidPick.paidModel);
      if (paidPick.paidModel === 'lamp') {
        const lp = Math.round(Number(form.lampPrice && form.lampPrice.value));
        if (!Number.isFinite(lp) || lp < 1 || lp > 50) {
          btn.disabled = false;
          btn.textContent = editId ? '保存修改' : '提交';
          return toast('灯火解锁要填一个解锁价：1～50 盏灯火');
        }
        fd.set('lampPrice', String(lp));
      } else {
        fd.delete('lampPrice');
      }
      fd.set('categories', JSON.stringify(cats)); // 多分类（第 0 个为主分类，提交顺序即选中顺序）
      fd.set('category', cats[0]);                // 兼容老字段
      // 关键词：编辑时整组照传（空数组＝作者清空了，服务端不再自动补）；
      // 新投稿一个都没有就不传 —— 让服务端按标题 / 简介 / 分类自动配，别用空数组把自动生成顶掉
      if (editId || kwList.length) fd.set('keywords', JSON.stringify(kwList));
      else fd.delete('keywords');
      fd.set('stage', submitStage);               // 已上线 / 等平台审核 / 还在做
      // 定时发布：时刻由发布时机弹窗统一给出（已是带时区 ISO，弹窗里校验过 5 分钟 / 14 天）。
      // 弹窗没开（预告 / 审核态、编辑已上线作品）时 timingResult 为空 → 传空串＝立即发布。
      const publishIso = (timingResult && timingResult.mode === 'scheduled') ? timingResult.iso : '';
      fd.set('publishAt', publishIso);
      if (submitStage === 'wip') {
        fd.set('progress', $('progressRange').value);
        fd.set('eta', $('etaInput').value || '');
      } else {
        fd.delete('progress');
        fd.delete('eta');
      }
      fd.delete('newCategory');
      fd.delete('images'); // 宣传图单独压缩后追加
      // 按形态的多个链接：收集后统一走 links 字段，散的 link/link_xxx 不单独传
      const linkValues = collectLinkValues(form);
      Object.keys(linkValues).forEach(t => fd.delete('link_' + t));
      fd.delete('link');
      fd.set('links', JSON.stringify(linkValues));

      // 编辑模式 / 草稿续填：没选新图就不传文件字段，让服务端沿用已有的图；
      // 宣传图告知服务器要删掉哪几张（keepExisting + removedImages）
      // 封面自动取自第一张图时，第 0 项单独走封面字段，不进宣传图列表
      const qrAllowed = ruleOfTypes(selectedTypes()).qr;
      const sendItems = gallerySendItems();
      const newFiles = sendItems.filter(it => it.kind === 'new').map(it => it.file);
      const keptUrls = sendItems.filter(it => it.kind === 'old').map(it => it.url);
      // 原有但已被删掉的宣传图
      const removedImages = originalImages.filter(u => !keptUrls.includes(u));
      if (editId || draftId) {
        if (!form.image.files.length) fd.delete('image');
        if (!qrAllowed || !form.qrcode.files.length) fd.delete('qrcode');
        // 图标（选填）：没选新图就删掉文件字段让服务端沿用；明确删过就带上 removeFavicon
        if (!form.favicon || !form.favicon.files.length) {
          fd.delete('favicon');
          if (favCleared) fd.set('removeFavicon', '1');
        }
        fd.set('keepExisting', '1');
        if (removedImages.length) fd.set('removedImages', JSON.stringify(removedImages));
        // 二维码被手动删除（且没选新的），或改了形态不再需要二维码
        if (!form.qrcode.files.length && (qrCleared || !qrAllowed)) fd.set('removeQrcode', '1');
      } else if (!qrAllowed) {
        fd.delete('qrcode');
      }
      // 实况视频（选填）：新选的由 FormData 原样带上（不压缩）；没选就删掉空文件字段，
      // 编辑 / 草稿续填时明确删过才带 removeLiveVideo 让服务端删掉旧文件
      if (!form.liveVideo || !form.liveVideo.files.length) {
        fd.delete('liveVideo');
        if (liveCleared && (editId || draftId)) fd.set('removeLiveVideo', '1');
      }
      // 草稿转正：告诉服务端这份内容来自哪份草稿，图片从草稿里取，成功后草稿自动消失
      if (draftId && !editId) fd.set('draftId', draftId);
      // 2026-12-21 站长：企业入驻并入普通作品接口，不再有独立表单/接口。
      // 从 /publish?kind=enterprise 进来的作品打上 enterprise=1，存到作品对象供后台统计企业入驻数；
      // 展示、排序、权益与普通作品完全一致，只是多一个可统计的来源标记。编辑态不覆盖原标记。
      if (!editId && new URLSearchParams(location.search).get('kind') === 'enterprise') {
        fd.set('enterprise', '1');
      }

      // 宣传图最终顺序：已有图为 URL，新图为 __new__<下标>（下标对应下面 append 的顺序）
      if (sendItems.length) {
        let n = -1;
        fd.set('imageOrder', JSON.stringify(sendItems.map(it =>
          it.kind === 'old' ? it.url : `__new__${++n}`)));
      }

      const file = form.image.files[0];
      if (file && file.type.startsWith('image/')) {
        const main = await resizeImage(file, 1600, 0.85);
        const thumb = await resizeImage(file, 960, 0.82);
        if (main) { fd.set('image', main, 'cover.jpg'); }
        if (thumb) { fd.set('thumb', thumb, 'thumb.jpg'); }
      }

      // 作品图标（选填）：方图压到 256 足够（首页那排只显示 26px），不传就不影响提交
      await waitFavAuto(2500);   // 刚贴完链接就点提交：等自动抓取一小会儿（最多 2.5 秒），抓到就一起带上
      const favFile = form.favicon && form.favicon.files[0];
      if (favFile && favFile.type && favFile.type.startsWith('image/')) {
        const fav = await resizeImage(favFile, 256, 0.92, 'image/png');
        fd.set('favicon', fav || favFile, fav ? 'favicon.png' : (favFile.name || 'favicon.png'));
      }

      // 宣传图：按界面顺序逐张压缩后追加（最多 9 张）。
      // 长边统一压到 1600：PC 宽幅图得 1600 宽，手机竖屏图得约 730×1600，各自清晰
      for (let i = 0; i < newFiles.length; i++) {
        const g = await resizeImage(newFiles[i], 1600, 0.82);
        fd.append('images', g || newFiles[i], `gallery-${i}.jpg`);
      }

      const res = await fetch(editId ? '/api/works/' + editId : '/api/works', {
        method: editId ? 'PUT' : 'POST', body: fd
      });
      const data = await res.json().catch(() => ({}));
      // 2026-12-03：回包 error 偶尔是对象，直接 new Error(obj) 会显示成
      // [object Object]（编辑提交截图里的那条）。用 errText 统一挑文案。
      if (!res.ok) throw new Error(errText(data.error, '提交失败'));

      const wasEdit = !!editId;
      const editedId = wasEdit ? editId : null;   // resetUploadForm 会把 editId 清掉，先留一份
      editFromDetail = false;   // 保存成功后详情由 openWork 重开，别再让 × 把它放回来
      const onPublishPage = document.body.classList.contains('publish-page-mode');
      if (!wasEdit) { clearDraft(); refreshDraftHint(); }   // 草稿已转正（服务端也删了），角标要跟着减
      if (onPublishPage) leavePublishPage();
      else { hideModal(uploadModal); resetUploadForm(); }
      const bonus = Number(data.osBonus) || 0;
      // 首件上传奖励拆两笔：上线即到 100 盏（可直接去「推荐」换推荐位），余款 24 小时后到账；
      // 后续每件 +50 仍是 48 小时后全额到账。
      const upReward = Number(data.uploadReward) || 0;
      const upInstant = Number(data.uploadRewardInstant) || 0;
      const upRest = Number(data.uploadRewardRest) || 0;
      const upHours = Number(data.uploadRewardReadyHours) || 0;
      let rewardHint = '';
      if (upInstant > 0) {
        rewardHint = ` 首件上传奖励 +${upInstant} 盏灯火已到账，可以去「推荐自己的作品」用灯火换个推荐位${upRest > 0 ? `；剩下 ${upRest} 盏 ${upHours} 小时无投诉后到账` : ''}。`;
      } else if (upReward > 0 && data.needReview) {
        rewardHint = upReward >= 200
          ? ` 首件上传奖励共 ${upReward} 盏：审核通过上线后先到 100 盏，余款 ${upHours} 小时后到账。`
          : ` 上传奖励 +${upReward} 盏将在审核通过上线 48 小时后到账。`;
      } else if (upReward > 0) {
        rewardHint = ` 上传奖励 +${upReward} 盏灯火将在 ${upHours || 48} 小时无投诉后到账。`;
      }
      const instantLive = !wasEdit && !data.anonymous && !data.needReview;
      // 定时发布：回包带 scheduledPending 时用专门的提示，别混用「已上线」那套文案
      const schedHint = data.scheduledPending && data.publishAt
        ? `定时发布成功，将于 ${fmtSchedTime(data.publishAt)} 自动上线；到点前不公开、不进日榜，仅你可预览。`
        : '';
      // 2026-12-07：定时作品到点前别人拿到链接也是 404，但服务端已放行作者本人。
      // 以前提示只说「还没公开」，作者以为没发成功、也不知道去哪看，直接给一个预览按钮。
      // 匿名投稿没有归属账号，预览照样 404，只有登录作者才给这个入口。
      const schedAction = (schedHint && data.id && state.user && !data.anonymous)
        ? { label: '预览作品页', onClick: () => window.open('/w/' + encodeURIComponent(data.id) + '?full=1', '_blank', 'noopener') }
        : null;
      // 关键词回执（2026-12-09）：全新的词要等站长确认。先说清楚「不影响展示、也能被搜到」，
      // 别让作者以为自己填的词被吞了；被系统归一的（记账工具→记账）也告知一句。
      const kwPending = Array.isArray(data.keywordsPending) ? data.keywordsPending : [];
      const kwAliased = Array.isArray(data.keywordsAliased) ? data.keywordsAliased : [];
      const kwNames = kwPending.slice(0, 2).join('、') + (kwPending.length > 2 ? '…' : '');
      const kwHint = kwPending.length
        ? `新关键词「${kwNames}」${kwPending.length > 2 ? `（共 ${kwPending.length} 个）` : ''}暂未进入标签广场，待站长确认；作品照常展示，也能被搜到。`
        : kwAliased.length
          ? `已把「${kwAliased[0].from}」归到「${kwAliased[0].to}」。`
          : '';
      const baseMsg = schedHint ? schedHint
        : wasEdit
          ? (bonus > 0 ? '修改已保存，开源奖励 +50 盏灯火已到账' : '修改已保存')
          : data.anonymous ? (data.status === 'approved' ? '提交成功，已通过 AI 初审直接上线' : '已提交，审核通过后上线（注册可免审直发）')
            : data.needReview ? '提交成功，AI 初审未通过，等待人工审核后展示'
              : bonus > 0 ? `提交成功，开源奖励 +50 盏灯火已到账 ·${rewardHint}作品页可点「外宣包」做宣传`
                : `提交成功 ·${rewardHint}作品页可点「外宣包」做宣传`;
      // 关键词回执独立成句，别和「修改已保存」黏成「修改已保存 1 个新关键词…」
      const baseSep = kwHint && !/[。！？.!?]$/.test(baseMsg) ? '。' : '';
      showToast(baseMsg + baseSep + kwHint, schedHint ? 8000 : (instantLive ? 5000 : undefined), 'ok', schedAction);
      // Umami 转化事件（2026-12-18）：投稿成功是「访问→注册→投稿」漏斗的终点，
      // 属性区分即时上线/待审/匿名/定时，方便看哪类投稿真正沉淀成作品；编辑保存不重复记。
      if (!wasEdit) trackUmami('work_submit', {
        instant_live: instantLive ? 1 : 0,
        need_review: data.needReview ? 1 : 0,
        anonymous: data.anonymous ? 1 : 0,
        scheduled: data.scheduledPending ? 1 : 0
      });
      if (bonus > 0 || Number(data.uploadRewardInstant) > 0) loadMe();   // 开源 / 首件即时到账后立刻刷新头部灯火数
      // 匿名投稿没有账号可查：直接打开「投稿进度」页，链接可收藏，之后随时回来看
      if (!wasEdit && data.statusUrl) {
        // 先把令牌记在本机：进度页只对这台设备显示「存到我名下」，链接转发出去不会带认领入口
        saveMyClaimToken(String(data.statusUrl).split('/s/')[1] || '', data.title);
        showToast('已提交，正在打开你的投稿进度页…', 2400, 'ok');
        setTimeout(() => { location.href = data.statusUrl; }, 1400);
        return;
      }
      // 编辑保存：就地换掉那一张卡，别整页重来。
      // 以前这里和「新投稿」共用 route()：列表清空重拉、排序切到「最新」、视图一藏一显把
      // 滚动位置钳回顶部——站长在首页中间改完一件作品，关掉弹窗就被甩回页首，像重载了一次。
      // 编辑不改变作品集合，只换内容；详情弹窗开着就把内容刷成刚存下的样子，也不重走整页路由。
      if (wasEdit) {
        // 改成预告 / 等平台上架后，作品就不该留在首页信息流里了：就地摘掉，别留一张过期的卡
        if (data.hidden || (data.stage || 'live') !== 'live') removeWorkFromList(editedId);
        else patchWorkInList(data);
        // 本人主页作品 tab 还开着：就地更新缓存，并把「找找」补全条重算（补完的那件不再催）
        {
          const ai = authorTabState.works.findIndex(x => String(x.id) === String(editedId));
          if (ai >= 0) {
            if (data.hidden || (data.stage || 'live') !== 'live') authorTabState.works.splice(ai, 1);
            else authorTabState.works[ai] = data;
            paintAuthorFindStrip();
          }
        }
        // 详情弹窗还开着（URL 仍是 /w/xxx）就把内容刷成刚存下的样子；?full=1 整页模式不弹窗，
        // 和以前 route() 在整页视图直接 return 的口径一致
        // 2026-12-10：设了固定链接的作品，地址栏是 /w/<slug>，两种形态都要认，否则改完详情还是旧的
        if (!isFullView() && (zmPath() === workPath(data) || zmPath() === '/w/' + encodeURIComponent(editedId))) openWork(editedId, false);
      } else {
        // 投完跳去「最新」看自己的作品：这是程序跳转，不写 dm_sort——
        // 用户可能习惯「最热」，不该因为投了一次稿就把习惯改掉
        state.sort = 'latest';
        renderFilters();   // 筛选栏「最新」tab 的文案跟着回到默认
        syncSortToggle();  // PC 排序按钮同步点亮「最新」
        // 独立页投完必须回首页，否则 route() 看见 /publish 又会摆出一张空表单（11-30）
        if (onPublishPage) navigate('/'); else route();
        // 即时上线的登录投稿：弹「发布成功」，顺手把新作品同步到酒馆
        if (instantLive && (data.stage || 'live') === 'live') openPublishOk(data);
      }
    } catch (err) {
      showToast(err.message, undefined, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '提交';
    }
    } finally {
      workSubmitting = false;
    }
  });
}

// ---------- 发布成功弹窗 ----------
// 登录投稿且即时上线才弹（见提交成功分支的调用条件）：匿名件没有账号、发不了酒馆；
// 审核中 / 预告的作品还没进公开列表，酒馆的「关联作品」也认不了它，所以一律不弹。
// 「转发到酒馆」复用散座发帖接口 /api/bar/posts：正文可留空（留空代写一句），
// workRef 传作品页链接，服务端解析出作品卡挂在帖子下面。
let pubokWork = null;
function openPublishOk(data) {
  const m = $('publishOkModal');
  if (!m || !state.user) return;
  pubokWork = data;
  const cnt = $('pubokCount');
  if (cnt) cnt.textContent = Math.max(1, Number(data.myWorks) || 1);
  paintAvatar($('pubokAva'), state.user.nickname || state.user.username || '?', state.user.avatar);
  const ta = $('pubokText');
  if (ta) ta.value = '';
  const btn = $('pubokSend');
  btn.disabled = false;
  btn.textContent = '发到酒馆';
  $('closePubOk').onclick = () => hideModal(m);
  bindMaskClose(m, () => { hideModal(m); pubokWork = null; });
  showModal(m);
}

async function submitPubok() {
  if (!pubokWork) return;
  const btn = $('pubokSend');
  if (btn.disabled) return;
  const ta = $('pubokText');
  let text = ((ta && ta.value) || '').trim();
  if (!text) {
    const t = String(pubokWork.title || '新作品').slice(0, 60);
    text = `刚上架新作品《${t}》，来碰杯！`;
  }
  if (text.length < 2) return showToast('至少写两个字', undefined, 'err');
  btn.disabled = true;
  try {
    const r = await fetch('/api/bar/posts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, workRef: location.origin + '/w/' + pubokWork.id })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '没发出去，再试一次');
    if (d.pendingReview) {
      btn.textContent = '已提交，待确认';
      showToast('发到酒馆了，不过这条提到了代理 / 中转类内容，等管理员确认后才会展示', undefined, 'err');
      return;
    }
    btn.textContent = '已发到酒馆 ✓';
    showToast('已同步到酒馆，散座里挂上了你的新作品卡'
      + (d.bonus > 0 ? `，+${d.bonus} 盏灯火到账` : ''), undefined, 'ok');
  } catch (err) {
    btn.disabled = false;
    showToast(err.message, undefined, 'err');
  }
}

async function copyPubokLink() {
  if (!pubokWork) return;
  const url = location.origin + '/w/' + pubokWork.id;
  try {
    await navigator.clipboard.writeText(url);
    showToast('作品链接已复制', undefined, 'ok');
  } catch {
    // 老浏览器 / 非 https 的兜底
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast('作品链接已复制', undefined, 'ok'); }
    catch { showToast('复制失败，手动选中复制一下', undefined, 'err'); }
    ta.remove();
  }
}

let pubokBound = false;
function setupPublishOk() {
  if (pubokBound) return;
  pubokBound = true;
  $('pubokSend').onclick = submitPubok;
  $('pubokCopy').onclick = copyPubokLink;
  $('pubokCard').onclick = () => {
    if (!pubokWork) return;
    shareWorkDirect(pubokWork.id);   // 分享图弹窗在 DOM 里排在本弹窗后面，直接叠上去
  };
  // 「让找找翻翻看」：关掉本弹窗，打开找找并用一句话介绍当问题直接开翻——
  // 让作者当场看到「别人说不清名字时能不能翻到这件」，翻不到就知道该回去补关键词
  const pf = $('pubokFind');
  if (pf) pf.addEventListener('click', () => {
    const w = pubokWork;
    const m = $('publishOkModal');
    if (m) hideModal(m);
    pubokWork = null;
    if (!w) return;
    const q = String(w.titleTag || w.titleName || w.title || '').trim().slice(0, 60);
    openFindBot(q);
    if (q) fbAsk(q);
  });
}

// 用 canvas 缩放图片，返回 Blob（失败时返回 null，让原图上传）
function resizeImage(file, maxSize, quality, mime) {
  return new Promise(resolve => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      // 2026-12-10 作品图标走 PNG：图标多半带透明底，转 JPEG 底色会变黑
      canvas.toBlob(b => resolve(b), mime || 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

// ---------- 作品简介：Markdown 编辑器 ----------
// 表单里仍是同一个 textarea 存 Markdown 源码（提交字段名不变，后端照旧存 prompt）；
// 「预览」Tab 用与详情页同一份渲染器（/md.js）现算，所见即所得、不发额外请求。
// 「插图」按钮：选图 → 传 /api/uploads/intro → 在光标处插入 ![图片](/uploads/...)
function setupMdEditor() {
  const box = $('mdEditor');
  if (!box || box._mdInit) return;
  box._mdInit = 1;
  const ta = box.querySelector('textarea[name="prompt"]');
  const preview = $('mdPreview');
  const tabs = Array.from(box.querySelectorAll('.md-tab'));
  if (!ta || !preview || !tabs.length) return;
  const isPreviewing = () => preview.hidden === false;
  const renderPreview = () => {
    const src = ta.value.trim();
    if (!src) { preview.innerHTML = '<p class="md-empty">还没有内容，切回「写」开始输入</p>'; return; }
    preview.innerHTML = window.MiniMd ? MiniMd.render(src) : escapeHtml(src).replace(/\n/g, '<br>');
  };
  tabs.forEach(btn => btn.addEventListener('click', () => {
    const isPreview = btn.dataset.mdTab === 'preview';
    tabs.forEach(b => b.classList.toggle('active', b === btn));
    ta.style.display = isPreview ? 'none' : '';
    preview.hidden = !isPreview;
    if (isPreview) renderPreview();
  }));

  // 插图上传（与封面同一套存储；服务端限登录、限类型、过内容安全闸）
  const imgBtn = $('mdImgBtn');
  if (imgBtn) {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/gif,image/webp';
    fileInput.hidden = true;
    box.appendChild(fileInput);
    imgBtn.addEventListener('click', () => {
      if (!state.user) { showToast('登录后就能在简介里放图', undefined, 'err'); openAuth('login'); return; }
      fileInput.click();
    });
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!f) return;
      if (f.size > 8 * 1024 * 1024) { showToast('图片不能超过 8MB', undefined, 'err'); return; }
      imgBtn.disabled = true;
      const oldText = imgBtn.textContent;
      imgBtn.textContent = '上传中…';
      try {
        const fd = new FormData();
        fd.append('file', f);
        const r = await fetch('/api/uploads/intro', { method: 'POST', body: fd, credentials: 'same-origin' });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.url) throw new Error(j.error || '上传失败，请重试');
        // 在光标处插入，独立一行（整行图片渲染成图块）
        const s = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
        const e = ta.selectionEnd == null ? s : ta.selectionEnd;
        const piece = (s > 0 && ta.value[s - 1] !== '\n' ? '\n' : '') + '![](' + j.url + ')\n';
        ta.value = ta.value.slice(0, s) + piece + ta.value.slice(e);
        const p = s + piece.length;
        try { ta.setSelectionRange(p, p); } catch { /* 老内核忽略 */ }
        ta.focus();
        if (isPreviewing()) renderPreview();
        showToast('图片已插入，切到「预览」看看效果');
      } catch (err) {
        showToast(err.message || '上传失败，请重试', undefined, 'err');
      }
      imgBtn.disabled = false;
      imgBtn.textContent = oldText;
    });
  }
}

// ---------- 投诉 / 复制链接 ----------
// 详情弹窗关闭后的回退导航（✕ 关闭 / 屏蔽作品 / 拉黑作者三处共用）。
// 首选 history.back()：详情是 pushState 进来的，退回原页，列表原样保留。
// 但真机上 history.state 可能丢（微信等内核在详情开着时重载页面不保留 state），
// 这时不能再兜底「回首页」——改用来源页就地 replaceState 回去。
// 来源按可信度排：同源 referrer（整页打开时它才是真的来源）→ 打开详情前记下的
// sessionStorage → 都没有才回首页（/w/ 直链落地）。
const DETAIL_FROM_TTL = 30 * 60e3;   // sessionStorage 里的来源只认半小时，别拿上次停留的旧页面乱回
// 顶部返回条文案：按来源页路径写出「返回榜单 / 返回发现」这类具体名字，
// 比一个光秃秃的 ✕ 好认。来源优先级和 leaveDetailNav 一致：state → sessionStorage → referrer。
function detailFromName() {
  let from = (history.state && history.state.dm === 'work' && history.state.from) || null;
  if (!from) { try { from = JSON.parse(sessionStorage.getItem('dmDetailFrom') || 'null'); } catch { from = null; } }
  let path = from && from.path;
  if (!path && document.referrer) {
    try { const u = new URL(document.referrer); if (u.origin === location.origin) path = u.pathname; } catch { /* 忽略畸形 referrer */ }
  }
  // 没有来源（/w/ 直链落地）时 leaveDetailNav 兜底回首页，文案就不能写「上一页」
  if (!path) return '首页';
  const names = {
    '/': '首页', '/rank': '榜单', '/find': '逛逛', '/discover': '逛逛', '/bar': '造梦酒馆',
    '/creators': '创作者', '/mini': '小程序', '/column': '精选专栏', '/chronicle': '造梦编年史',
    '/favs': '我的收藏', '/likes': '我的点赞', '/following': '我的关注', '/tags': '标签广场', '/me': '我的',
    '/guide': '外宣指南', '/tasks': '任务', '/settings': '设置'
  };
  if (names[path]) return names[path];
  if (path.startsWith('/tag/')) return '标签广场';
  if (path.startsWith('/list/')) return '合集';
  if (path.startsWith('/u/')) return '作者主页';
  if (path.startsWith('/w/')) return '';   // 从另一件作品点进来，不叫「返回作品」——直接说返回上一页
  return '上一页';
}
function paintDetailBack() {
  const btn = $('detailBack');
  if (!btn) return;
  if (!document.body.classList.contains('on-work')) { btn.style.display = 'none'; return; }
  const name = detailFromName();
  // 箭头单独包 span（2026-12-01）：hover 只让箭头往左滑，文字位置不动。
  // 用 innerHTML 就得自己转义——来源名来自历史记录/页面标题，可能带尖括号。
  btn.innerHTML = '<span class="nav-back-arrow" aria-hidden="true">←</span>返回' +
    escapeHtml(name ? name : '上一页');
  btn.style.display = '';
}
function leaveDetailNav(keepList) {
  if (!zmPath().startsWith('/w/')) return;
  if (detailLeaving) return; // 连点 ✕：别把 back() 打两份，多退一页就窜到别的页面了
  if (history.state && history.state.dm === 'work') {
    detailLeaving = true;
    if (keepList) skipNextListReload = true; // 列表还在页面上，退回时别重载
    history.back();
    return;
  }
  // 走到这里说明详情是「整页」打开的（新标签 / 站内别的页直接链到 /w/xxx / 重载后 state 丢了）：
  // 同源 referrer 就是真正的来源页，优先级高于可能过期的 sessionStorage 备份
  try {
    const ref = document.referrer ? new URL(document.referrer) : null;
    if (ref && ref.origin === location.origin && ref.pathname && !ref.pathname.startsWith('/w/')) {
      history.replaceState({}, '', ref.pathname + (ref.search || ''));
      route(); // 整页打开时列表是空的，route 里会按需重拉
      return;
    }
  } catch { /* referrer 畸形就当没有 */ }
  let from = (history.state && history.state.from) || null;
  if (!from) {
    try { from = JSON.parse(sessionStorage.getItem('dmDetailFrom') || 'null'); } catch { from = null; }
  }
  if (from && from.at && Date.now() - from.at > DETAIL_FROM_TTL) from = null;   // 过期的旧来源不可信
  if (from && from.path && !String(from.path).startsWith('/w/')) {
    history.replaceState({}, '', from.path + (from.search || ''));
    route();
    return;
  }
  history.pushState({}, '', zmUrl('/')); route();
}

function setupDetailActions() {
  // 送灯火面板在 HTML 里是挂在详情弹窗内部的（它本来就是「详情页里点送灯火」的弹层），
  // 但 2026-11-15 起卡片扇面也能直接送灯火 —— 详情没开时，这个面板会跟着祖先
  // display:none 一起消失，表现成「点了没反应」。遮罩本身是 position:fixed + 独立
  // z-index(120)，挪到 body 下渲染一模一样，两个入口就都能用；顺带也不会再出现
  // 「详情关了、面板还开着但看不见」的滚动锁泄漏。
  if ($('tipPanel') && $('tipPanel').parentElement !== document.body) document.body.appendChild($('tipPanel'));
  $('closeDetail').onclick = () => {
    // 先记「退回时列表不重拉」，再收详情：hideModal 会把 body.on-work 摘掉，
    // 但 history.state.dm 还在，leaveDetailNav 照旧 history.back() 回来源页。
    leaveDetailNav(true);
    hideModal(detailModal);
    hideCollPop();   // 详情关了，贴着竖排条的合集小面板不能孤零零留在页面上
  };
  // 顶部返回条：和右上角 ✕ 走同一段返回逻辑，只是更显眼
  if ($('detailBack')) $('detailBack').onclick = () => $('closeDetail').click();
  // 整页形态没有遮罩可点：只有弹窗形态（老缓存 / 兼容路径）才让点背景关闭，
  // 不然页面两侧的留白一碰就退回上一页，很难用。
  bindMaskClose(detailModal, () => {
    if (!document.body.classList.contains('on-work')) $('closeDetail').click();
  });
  // 工具详情弹窗（作品流工具卡点开）：三个关闭口都收在这里
  if ($('closeToolDetail')) $('closeToolDetail').onclick = closeToolDetail;
  if ($('tdClose')) $('tdClose').onclick = closeToolDetail;
  if (toolModal) bindMaskClose(toolModal, closeToolDetail);
  // 「不再提示此工具」：记 localStorage 后关弹窗并重挂，这张卡当场消失
  if ($('tdHide')) $('tdHide').onclick = () => {
    if (!TD_CUR) return;
    hideToolFeed(TD_CUR.id);
    closeToolDetail();
    mountToolCards();
  };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && toolModal && toolModal.style.display === 'flex') closeToolDetail();
  });
  $('galPrev').onclick = () => setDetailImage(galState.idx - 1);
  $('galNext').onclick = () => setDetailImage(galState.idx + 1);
  // 点大图全屏看：刚滑完翻图手势的那一下不算点击
  $('detailImg').onclick = () => {
    if (Date.now() - detailSwipeAt < 600) return;
    openImgFull();
  };

  // 缩略图条左右滚动箭头：按需显隐，点击平滑滚动
  const galEl = $('detailGallery');
  $('thumbPrev').onclick = () => galEl.scrollBy({ left: -260, behavior: 'smooth' });
  $('thumbNext').onclick = () => galEl.scrollBy({ left: 260, behavior: 'smooth' });
  galEl.addEventListener('scroll', updateThumbArrows, { passive: true });
  window.addEventListener('resize', () => {
    updateThumbArrows();
    // 2026-12-04：窗口变了大图显示高度也变，箭头锁定的位置要跟着重算一次
    const media = $('detailMedia');
    if (media && galState.arrowTop != null) {
      galState.arrowTop = null;
      media.style.removeProperty('--gal-arrow-top');
      lockGalleryArrowTop();
    }
  });

  // 操作栏「评论 N」→ 滚到评论区并聚焦输入框；评论区在截图和介绍之后，不滚很难被发现
  $('detailCmt').onclick = () => {
    const box = document.getElementById('detailComments');
    if (!box) return;
    try { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    catch { box.scrollIntoView(); }
    const input = document.getElementById('commentInput');
    if (!input) return;
    // 等滚动落定再聚焦，否则手机键盘弹出会把页面顶回去
    setTimeout(() => { try { input.focus({ preventScroll: true }); } catch { input.focus(); } }, 380);
  };

  // 抢先说一句（2026-12-03）：五个快捷句已并入 #commentKind，和类型胶囊同组。
  // 点击处理挪到 07-detail.js 的 setupCommentKindTabs()：那里还要同步 data-kind，
  // 两处分开绑会出现「句干填了但类型没切」的半状态。此处只留说明，不再单独绑事件。

  $('detailLike').onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    // 点赞 / 取消点赞：按钮上是什么态就按反态发（不再像以前那样点赞过就直接 return，
    // 那时候点第二下是纯死点击，用户根本不知道发生了什么）
    const likedNow = $('detailLike').classList.contains('liked');
    const res = await fetch(`/api/works/${w.id}/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: !likedNow })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || '操作失败', undefined, 'err'); return; }
    if (data.self) { showToast('不能给自己的作品点赞', undefined, 'err'); return; }
    const now = data.liked === true;
    paintDetailLikes(data.likes);
    paintLikeBtn(w, now);
    // 匿名访客没有账号，只能把已赞态记在本机；登录用户的已赞态由服务端按账号下发
    try {
      if (now) localStorage.setItem('liked:' + w.id, '1');
      else localStorage.removeItem('liked:' + w.id);
    } catch { /* 隐私模式写不进就算了 */ }
    showToast(now ? '已点赞' : '已取消点赞', undefined, 'ok');
    trackAction('like', { on: now ? '1' : '0' });
  };

  // 详情弹窗里的收藏按钮（需登录，与卡片 ★ 和顶部「收藏」列表同源）
  $('detailFav').onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    const added = await toggleFav(w.id);
    if (added === null) return;
    renderDetailFav(w.id);
    paintFavButtons(w.id);
    showToast(added ? '已加入收藏' : '已取消收藏', undefined, 'ok');
  };
  // 2026-11-23：详情页竖排条的「加入合集」已撤——和 ★收藏 并排两个「存起来」的动作
  // 分不清。合集入口收进 /favs 的收藏作品上（见 loadFavPage），这里不再重复占一颗按钮。

  // ---------- 打赏（灯火转移） ----------
  // 档位与服务端一致；余额、档位选择、最近打赏名单都归这个面板管。
  // 防洗分在服务端：登录限定、固定档位、每人/每设备每天转出上限、同设备对同作者限量。
  const TIP_AMOUNTS = [1, 2, 5, 10];
  let tipSelAmount = 0;
  let tipAuthorTarget = null;   // 非 null = 作者页直送模式（送给人，不挂作品）；作品打赏时保持 null
  // 卡片扇面「送灯火」时面板挂的作品：不走详情弹窗，state.currentWork 可能就是空的或上一件，
  // 所以发送 / 出小程序码都以这个为准（详情弹窗进来的就是 state.currentWork 本身）
  let tipWorkTarget = null;
  // 2026-12-25 幂等号：同一次打赏（同一目标+同一档位）失败重试共用一个 reqId，服务端据此不重复扣灯火
  let tipReqId = '';
  let tipReqFp = '';

  // 小程序看广告代送黄条文案：作品模式落「这件作品」，作者直送模式落「TA 的作品」。
  // 直送面板没有挂作品，出码时现挑这位作者最热的一件——广告代送本来就是「为作品点灯」，
  // 有主作品的灯火全额进作者账，和直送是同一个去向（2026-11-16 站长要求直送弹窗也带上）
  const TMA_TXT_WORK = '不花自己的灯火：进小程序打开这件作品，看完一支视频广告，平台就代你送 50 盏（每天 3 次）';
  const TMA_TXT_AUTHOR = '不花自己的灯火：进小程序打开 TA 的作品，看完一支视频广告，平台就代你送 50 盏（每天 3 次）';
  const setTipMiniAdText = t => { const em = $('tipMiniAd') && $('tipMiniAd').querySelector('.tma-txt em'); if (em) em.textContent = t; };
  // 2026-12-04 看广告代送入口下掉（线上 24 笔里 23 笔是站长侧、真实外部仅 1 笔，无真实收入）。
  // 面板各入口已全站隐藏，这条黄条再补一道常驻隐藏，防止历史链接/残留 hook 把它露出来。
  // 出码接口与文案逻辑都留着，回滚删掉这一行即可。
  const miniAd = $('tipMiniAd');
  if (miniAd) miniAd.style.display = 'none';

  // 档位按钮：作品打赏和作者直送共用同一套
  const renderTipAmounts = () => {
    $('tipAmounts').innerHTML = TIP_AMOUNTS.map(a =>
      `<button type="button" class="tip-amount" data-amount="${a}">${a} 盏</button>`).join('');
    $('tipAmounts').querySelectorAll('.tip-amount').forEach(b => {
      b.onclick = () => {
        tipSelAmount = Number(b.dataset.amount);
        $('tipAmounts').querySelectorAll('.tip-amount').forEach(x => x.classList.toggle('active', x === b));
        $('tipSend').disabled = false;
      };
    });
    // 默认选中 5 盏
    const defaultBtn = $('tipAmounts').querySelector('.tip-amount[data-amount="5"]');
    if (defaultBtn) {
      tipSelAmount = 5;
      defaultBtn.classList.add('active');
      $('tipSend').disabled = false;
    } else {
      $('tipSend').disabled = true;
    }
  };

  // 注入到顶层：openWork 每次换作品时调用（弹窗收起、档位清空、余额重画）
  resetTipPanel = function (w) {
    hideModal($('tipPanel'));
    tipSelAmount = 0;
    tipAuthorTarget = null;
    tipWorkTarget = null;
    // 匿名/游客投稿的作品也能送灯火：文案改成「记在作品上」，不承诺转给作者
    const claimed = !!(w && w.claimed);
    $('tipPanelTitle').textContent = claimed ? '为作者点亮一盏灯火' : '为这件作品点亮一盏灯火';
    $('tipNote').textContent = claimed
      ? '灯火全额记到作者账上；每人每天给同一位作者最多送 50 盏（同一网络下也一样，最多分 5 笔）。'
      : '作者还没绑定账号，你的灯火会记在这件作品上（计入作品灯火数与榜单综合分），不转给任何人；每人每天转出有上限，同一网络下一件作品最多送 5 笔。';
    renderTipAmounts();
    // 作者主页入口：详情页「送灯火」按钮打开面板时兜底一个主页跳转
    const home = $('tipAuthorHome');
    if (claimed && w && w.author && w.author !== '匿名') {
      home.style.display = '';
      home.textContent = `访问 @${dname(w)} 的主页 →`;
    } else home.style.display = 'none';
    $('tipRecent').innerHTML = '';
    updateTipBalance();
  }

  function updateTipBalance() {
    const pts = state.user ? Number(state.user.points || 0) : 0;
    $('tipBalance').innerHTML = state.user ? `我的灯火 <b>${pts}</b> 盏` : '登录后才能送灯火';
  }

  // 作者页直送：不挂作品，灯火全额转到作者账上（2026-11-13）
  function openAuthorTipPanel(uid, shown) {
    tipAuthorTarget = uid;
    tipWorkTarget = null;
    tipSelAmount = 0;
    // 直送模式也亮「小程序看广告替送 50 盏」：没有作品可挂，点黄条时现挑 TA 最热的一件出码
    // 2026-12-04 入口下掉：黄条常驻隐藏（原来这里会 style.display='' 重新点亮），文案逻辑留着便于回滚
    setTipMiniAdText(TMA_TXT_AUTHOR);
    $('tipPanelTitle').textContent = `给 @${shown} 送灯火`;
    $('tipNote').textContent = '灯火全额转到作者账上；每人每天给同一位作者最多送 50 盏（同一网络下也一样，最多分 5 笔）。';
    $('tipAuthorHome').style.display = 'none';
    renderTipAmounts();
    $('tipRecent').innerHTML = '';
    showModal($('tipPanel'));
    updateTipBalance();
  }
  openAuthorTipPanelHook = openAuthorTipPanel;   // 顶层钩子：作者主页（loadAuthor）从这里进面板

  async function openTipPanel(w) {
    const p = $('tipPanel');
    tipWorkTarget = w || null;
    // 居中弹窗：点「送灯火」立刻有反馈，不会再被当成点了没反应
    showModal(p);
    // 看广告代送黄条两种模式都亮：作品模式挂当前作品，作者直送模式点黄条时现挑作品出码
    // 2026-12-04 入口下掉：同上，不再重新点亮黄条
    setTipMiniAdText(TMA_TXT_WORK);   // 两种模式共用一条黄条，文案跟着模式切回来
    updateTipBalance();
    // 最近打赏名单（打开时拉一次），顺手校准总额（别人可能刚打赏过）
    try {
      const r = await fetch(`/api/works/${w.id}/tips`);
      const d = await r.json();
      if (r.ok) {
        $('tipRecent').innerHTML = (d.recent || []).map(t => {
          const date = new Date(t.at);
          const md = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
          return `<div>${escapeHtml(t.name)} 送了 <b>${t.amount}</b> 盏 <span style="opacity:.7">· ${md}</span></div>`;
        }).join('');
        const num = $('detailTipsNum');
        if (num && typeof d.total === 'number') num.textContent = d.total;
      }
    } catch { /* 名单拉不到不影响打赏 */ }
  }

  $('detailTip').onclick = () => {
    const w = state.currentWork;
    if (!w) return;
    if (w.owned) { showToast('自己的作品就不用送灯火啦'); return; }
    if (!state.user) { openAuth('login'); return; }
    openTipPanel(w);
  };
  // 卡片扇面里的「送灯火」：不打开详情弹窗，直接开这面板。
  // 面板标题 / 说明要看 claimed（作者绑没绑账号），卡片列表不带这个字段，
  // 所以先补一次 /api/works/:id，再走详情页同一套 resetTipPanel + openTipPanel。
  openWorkTipPanelHook = async function (id) {
    try {
      const r = await fetch('/api/works/' + encodeURIComponent(id), { cache: 'no-store' });
      const w = await r.json().catch(() => ({}));
      if (!r.ok || w.error) { showToast(w.error || '作品信息没拉到，稍后再试', undefined, 'err'); return; }
      if (w.owned) { showToast('自己的作品就不用送灯火啦'); return; }
      resetTipPanel(w);
      openTipPanel(w);
    } catch { showToast('网络异常，请稍后再试', undefined, 'err'); }
  };
  $('tipClose').onclick = () => { hideModal($('tipPanel')); };
  // 「小程序看广告替送 50 盏」入口：出一张直达作品详情页的小程序码（scene=w:<作品id>），
  // 用户扫码落在小程序详情页 → 底部「看广告替作品点灯」，平台代送不扣自己的余额。
  // 作品模式落当前作品；作者直送模式没挂作品，现挑 TA 最热的一件落码（代送全额进作者账）。
  // 码取不到（微信未配置 / 接口抽风）就退回旧的通用小程序弹窗兜底。
  let tipMiniAdBusy = false;
  $('tipMiniAd').onclick = async () => {
    if (tipMiniAdBusy) return;
    let w = tipWorkTarget || state.currentWork;
    const go = $('tipMiniAd').querySelector('.tma-go');
    if (go) go.textContent = '出码中…';
    tipMiniAdBusy = true;
    const fallback = () => {
      hideModal($('tipPanel'));
      const m = $('miniModal');
      if (m) showModal(m);
    };
    if (!w && tipAuthorTarget) {
      // 作者直送模式：面板不挂作品，现拉作者主页挑一件出码。按灯火数取最热的一件
      //（灯火打平比点赞数），广告代送落在这件作品上、全额进作者账，与直送同一去向；
      // 一件可见作品都没有（收起主页 / 空号）就退回通用小程序弹窗，让人自己进去找
      try {
        const r = await fetch('/api/authors/' + encodeURIComponent(tipAuthorTarget), { cache: 'no-store' });
        const d = await r.json().catch(() => ({}));
        const list = (d && d.works) || [];
        w = list.slice().sort((a, b) =>
          ((b.tipsTotal || 0) - (a.tipsTotal || 0)) || ((b.likes || 0) - (a.likes || 0)))[0] || null;
      } catch { /* 拉不到就走下面的 fallback */ }
    }
    if (!w) { fallback(); return; }
    try {
      const r = await fetch('/api/mini/tip-qr?workId=' + encodeURIComponent(w.id));
      const d = await r.json();
      if (!r.ok || !d.qr) throw new Error(d.error || 'no qr');
      hideModal($('tipPanel'));
      openQrZoom(d.qr, tipWorkTarget
        ? '微信扫一扫，进小程序打开这件作品，看完一支广告就替 TA 送 50 盏'
        : '微信扫一扫，进小程序打开 TA 的作品，看完一支广告就替 TA 送 50 盏');
    } catch {
      fallback();
    } finally {
      tipMiniAdBusy = false;
      if (go) go.textContent = '去小程序 ›';
    }
  };
  // 点遮罩空白处也能关
  bindMaskClose($('tipPanel'), () => $('tipClose').click());

  $('tipSend').onclick = async () => {
    if (!tipSelAmount) return;
    const btn = $('tipSend');
    btn.disabled = true;
    // 同一次送灯火（目标+档位不变）重试沿用同一个 reqId；成功或换档位后重新生成
    const tipTgt = tipAuthorTarget ? ('a:' + tipAuthorTarget) : ('w:' + ((tipWorkTarget || state.currentWork || {}).id || ''));
    const tipFp = tipTgt + '|' + tipSelAmount;
    if (!tipReqId || tipReqFp !== tipFp) {
      tipReqId = 'tip-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      tipReqFp = tipFp;
    }
    try {
      // 作者页直送：送给人，不挂作品；面板由 openAuthorTipPanel 打开
      if (tipAuthorTarget) {
        const res = await fetch(`/api/authors/${encodeURIComponent(tipAuthorTarget)}/tip`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: tipSelAmount, reqId: tipReqId })
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || '送灯火失败');
        refreshPointsUI(d.points);
        updateTipBalance();
        showToast(`已送出 ${d.amount} 盏灯火，作者会收到站内消息`, undefined, 'ok');
        trackAction('tip', { target: 'author' });
        hideModal($('tipPanel'));
        tipAuthorTarget = null;
        tipSelAmount = 0;
        tipReqId = ''; tipReqFp = '';
        return;
      }
      const w = tipWorkTarget || state.currentWork;
      if (!w) return;
      const res = await fetch(`/api/works/${w.id}/tip`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: tipSelAmount, reqId: tipReqId })
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || '送灯火失败');
      refreshPointsUI(d.points);       // 头部灯火徽章、推荐面板余额卡就地刷新
      updateTipBalance();
      w.tipsTotal = d.tipsTotal;
      w.tipsCount = d.tipsCount;
      const num = $('detailTipsNum');
      if (num) num.textContent = d.tipsTotal;
      showToast(d.anonymousWork
        ? `已送出 ${d.amount} 盏灯火，记在这件作品上`
        : `已送出 ${d.amount} 盏灯火，作者会收到站内消息`, undefined, 'ok');
      trackAction('tip', { target: 'work' });
      hideModal($('tipPanel'));
      tipSelAmount = 0;
      tipReqId = ''; tipReqFp = '';
    } catch (err) {
      showToast(err.message, undefined, 'err');
      btn.disabled = false;   // 余额不足等可重试错误：保留档位选择
    }
  };

  $('detailAuthor').onclick = () => {
    const w = state.currentWork;
    if (!w) return;
    // 点作者名 = 进作者主页（2026-11-13 改回）；送灯火在主页有直送入口，详情页「送灯火」按钮照旧
    hideModal(detailModal);
    navigate('/u/' + encodeURIComponent(w.authorId || w.author));
  };
  // 送灯火面板里的「作者主页」入口：关掉面板和详情一起跳
  // （卡片扇面进来的没有详情可关，tipWorkTarget 里那件作品才是这次要看的作者）
  $('tipAuthorHome').onclick = () => {
    const w = tipWorkTarget || state.currentWork;
    if (!w) return;
    hideModal($('tipPanel'));
    hideModal(detailModal);
    navigate('/u/' + encodeURIComponent(w.authorId || w.author));
  };

  // ---- 兑换码：访客领取 ----
  $('detailRedeem').onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    const btn = $('detailRedeem');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/works/${w.id}/redeem`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '领取失败');
      $('codeDisplay').textContent = d.code;
      showModal($('codeModal'));
      if (!d.again && w.codesLeft > 0) { w.codesLeft = Math.max(0, w.codesLeft - 1); btn.textContent = w.codesLeft > 0 ? `兑换码（剩 ${w.codesLeft}）` : '查看我领的码'; }
    } catch (err) { showToast(err.message, undefined, 'err'); }
    finally { btn.disabled = false; }
  };

  $('closeCode').onclick = () => hideModal($('codeModal'));
  bindMaskClose($('codeModal'), () => hideModal($('codeModal')));
  $('copyCodeBtn').onclick = async () => {
    const code = $('codeDisplay').textContent;
    try { await navigator.clipboard.writeText(code); showToast('兑换码已复制', undefined, 'ok'); }
    catch { showToast(code); }
  };

  // ---- 兑换码：作者管理 ----
  $('detailCodes').onclick = () => {
    if (!state.currentWork) return;
    $('codeAddInput').value = '';
    $('codeManageList').innerHTML = '<div class="code-empty">加载中…</div>';
    showModal($('codeManageModal'));
    loadCodeManage();
  };
  $('closeCodeManage').onclick = () => hideModal($('codeManageModal'));
  bindMaskClose($('codeManageModal'), () => hideModal($('codeManageModal')));

  $('codeAddBtn').onclick = async () => {
    const w = state.currentWork;
    const text = $('codeAddInput').value.trim();
    if (!w || !text) { showToast('先粘贴或输入兑换码'); return; }
    const btn = $('codeAddBtn');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/works/${w.id}/codes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codes: text })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '添加失败');
      $('codeAddInput').value = '';
      showToast(d.dup ? `添加 ${d.added} 个，跳过重复 ${d.dup} 个` : `已添加 ${d.added} 个兑换码`, undefined, 'ok');
      loadCodeManage();
      if (w.codesTotal !== undefined) { w.codesTotal += d.added; w.codesLeft += d.added; renderCodeButtons(w); }
    } catch (err) { showToast(err.message, undefined, 'err'); }
    finally { btn.disabled = false; }
  };

  async function loadCodeManage() {
    const w = state.currentWork;
    if (!w) return;
    try {
      const res = await fetch(`/api/works/${w.id}/codes`, { credentials: 'same-origin' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '加载失败');
      const list = d.codes || [];
      $('codeManageList').innerHTML = list.length
        ? list.map(c => `<div class="code-row${c.status === 'taken' ? ' taken' : ''}">
            <span class="code-val">${escapeHtml(c.code)}</span>
            <span class="code-state">${c.status === 'taken' ? '已被领取' : '未领取'}</span>
            ${c.status === 'taken' ? '' : `<button type="button" class="code-del" data-code="${escapeHtml(c.code)}">删除</button>`}
          </div>`).join('')
        : '<div class="code-empty">还没有兑换码，在上面粘贴添加吧</div>';
    } catch (err) { $('codeManageList').innerHTML = `<div class="code-empty">${escapeHtml(err.message)}</div>`; }
  }

  $('codeManageList').addEventListener('click', async e => {
    const b = e.target.closest && e.target.closest('.code-del');
    if (!b) return;
    const w = state.currentWork;
    if (!w) return;
    try {
      const res = await fetch(`/api/works/${w.id}/codes/delete`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: b.dataset.code })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || '删除失败');
      showToast('已删除', undefined, 'ok');
      loadCodeManage();
    } catch (err) { showToast(err.message, undefined, 'err'); }
  });

  $('copyLinkBtn').onclick = async () => {
    // 登录用户分享时带上自己的 ref：好友通过它访问 / 注册，会算到你的分享成绩里
    const url = withRef(location.origin + '/w/' + state.currentWork.id);
    try {
      await navigator.clipboard.writeText(url);
      showToast(state.user ? '链接已复制（带你的分享码，好友访问会计入你的分享）' : '链接已复制，可以分享给朋友了', undefined, 'ok');
    } catch {
      showToast(url);
    }
  };

  // 分享卡片：Canvas 现场生成，带截图/简介/二维码
  $('shareCardBtn').onclick = () => {
    const w = state.currentWork;
    if (!w) return;
    openShareCard(w);
  };

  $('openReport').onclick = () => { showModal(reportModal); };
  $('closeReport').onclick = () => { hideModal(reportModal); };
  bindMaskClose(reportModal, () => hideModal(reportModal));

  // ---- 分类有误（2026-11-18）----
  // 用户在列表/详情发现分类挂错，直接提一个更合适的分类。这里只提交建议、不动作品数据：
  // 服务端进 reports.json（kind='cat'），后台「投诉处理」里由管理员/站长核实采纳，采纳后才改分类。
  const catFixModal = $('catFixModal');
  let catFixCats = null;   // /api/categories 缓存（去掉「全部」），反复开弹窗不用重复拉
  const catsOfWork = w => (Array.isArray(w.categories) && w.categories.length
    ? w.categories.filter(Boolean)
    : (w.category ? [w.category] : []));
  $('openCatFix').onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    const cur = catsOfWork(w);
    $('catFixCur').innerHTML = cur.length
      ? `现在挂在 <b>${escapeHtml(cur.join(' / '))}</b> 下，选一个你觉得更合适的分类。`
      : '这件作品还没挂分类，选一个你觉得合适的。';
    $('catFixWant').innerHTML = '<option value="">加载中…</option>';
    $('catFixNote').value = '';
    showModal(catFixModal);
    try {
      if (!catFixCats) {
        const list = await (await fetch('/api/categories', { cache: 'no-store' })).json();
        catFixCats = (Array.isArray(list) ? list : []).filter(c => c && c !== '全部');
      }
      // 已经挂着的分类不再给（服务端同样会拦，前端先筛掉省一次报错）
      const opts = catFixCats.filter(c => !cur.includes(c));
      $('catFixWant').innerHTML = opts.length
        ? '<option value="">请选择…</option>' + opts.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')
        : '<option value="">这件作品已经挂满分类了</option>';
    } catch {
      $('catFixWant').innerHTML = '<option value="">分类加载失败，刷新后再试</option>';
    }
  };
  $('closeCatFix').onclick = () => hideModal(catFixModal);
  bindMaskClose(catFixModal, () => hideModal(catFixModal));
  $('catFixForm').addEventListener('submit', async e => {
    e.preventDefault();
    const w = state.currentWork;
    if (!w) return;
    const want = $('catFixWant').value;
    if (!want) { showToast('先选一个分类', undefined, 'err'); return; }
    const btn = $('catFixSubmit');
    btn.disabled = true; btn.textContent = '提交中…';
    try {
      const res = await fetch(`/api/works/${encodeURIComponent(w.id)}/cat-suggest`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ want, note: $('catFixNote').value })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '提交失败');
      hideModal(catFixModal);
      showToast(data.message || '建议已收到，核实后我们会调整分类', undefined, 'ok');
    } catch (err) {
      showToast(err.message, undefined, 'err');
    } finally {
      btn.disabled = false; btn.textContent = '提交建议';
    }
  });

  // ---- 认领作品 ----
  const claimModal = $('claimModal');
  const claimFormEl = $('claimForm');
  // 按钮文案跟着「有没有填暗号」走：填了暗号 = 立即认领，别再让人以为还要等审核
  const syncClaimBtn = () => {
    const btn = $('claimBtn');
    if (!btn || btn.disabled) return;
    const hasCode = !!(claimFormEl.code && claimFormEl.code.value.trim());
    btn.textContent = hasCode ? '用暗号立即认领' : '提交认领申请';
  };
  if (claimFormEl.code) claimFormEl.code.addEventListener('input', syncClaimBtn);
  $('claimEntry').onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    if (!state.user) { openAuth('login'); return; }
    if (w.claimAuthMine) {
      // 授权一键认领：站长已把作品授权给当前登录账号，确认后直接归到名下（服务端复验身份）
      if (!confirm(`站长已把「${w.title}」授权给你。\n确定一键认领到自己名下吗？\n认领后：署名、「我的作品 / 数据看板」、编辑与推广权限都归你。`)) return;
      const btn = $('claimEntry');
      btn.disabled = true;
      try {
        const res = await fetch('/api/works/' + w.id + '/claim', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(data.error || '认领失败', undefined, 'err'); btn.disabled = false; return; }
        state.myClaims.push({ workId: w.id, status: 'approved', createdAt: new Date().toISOString() });
        showToast('认领成功，作品已归到你名下', undefined, 'ok');
        openWork(w.id, false); // 刷新详情：认领入口消失、管理条出现
      } catch { showToast('提交失败，请检查网络', undefined, 'err'); btn.disabled = false; }
      return;
    }
    claimFormEl.reset();
    $('claimWorkTitle').value = w.title;
    // 暗号输入框只在「这件作品设了暗号」时出现（服务端只回「有没有」，暗号本身不下发）
    const codeBox = $('claimCodeBox');
    if (codeBox) codeBox.style.display = w.claimCodeOn ? '' : 'none';
    // 暗号认领额外奖励：站长给这件作品单独承诺的一笔，认领前先把「多少」讲清楚。
    // 原因（如「微信好友」）不在弹窗里展示——弹窗任何访客都打得开，原因属于站长和作者的私下约定；
    // 只在认领成功后的站内消息里说给认领者听（server.js finishCodeClaim 的 addNotice）。没有这项就整块藏掉。
    const bonusTip = $('claimBonusTip');
    if (bonusTip) {
      const b = (w.claimCodeOn && w.claimBonus && w.claimBonus.points > 0) ? w.claimBonus : null;
      if (b) {
        bonusTip.innerHTML = `填对暗号并认领成功，额外送 <b>${b.points} 盏灯火</b>`
          + '（默认的上传奖励照发，这是另外加的一笔）';
        bonusTip.style.display = '';
      } else {
        bonusTip.style.display = 'none';
        bonusTip.textContent = '';
      }
    }
    syncClaimBtn();
    showModal(claimModal);
    setTimeout(() => {
      const codeInput = claimModal.querySelector('input[name="code"]');
      if (w.claimCodeOn && codeInput) codeInput.focus();
      else claimModal.querySelector('textarea[name="evidence"]').focus();
    }, 60);
  };
  $('closeClaim').onclick = () => hideModal(claimModal);
  bindMaskClose(claimModal, () => hideModal(claimModal));

  // 直接加站长微信认领（2026-12-29 站长）：与站内交证据并行的快捷通道，弹站长微信码直接核实归属。
  // 弹窗模板懒注入，所以等首次点击时再绑定关闭与「不方便扫码」降级，避免初始化时拿到 null。
  let claimWxBound = false;
  const claimWxBtn = $('claimWxBtn');
  if (claimWxBtn) claimWxBtn.onclick = () => {
    const wxModal = $('claimWxModal');
    const closeWx = $('closeClaimWx');
    if (!wxModal || !closeWx) return;
    if (!claimWxBound) {
      claimWxBound = true;
      const close = () => hideModal(wxModal);
      closeWx.onclick = close;
      bindMaskClose(wxModal, close);
      wxModal.querySelectorAll('[data-fb]').forEach(b => b.addEventListener('click', close));
    }
    showModal(wxModal);
  };

  $('claimForm').addEventListener('submit', async e => {
    e.preventDefault();
    const w = state.currentWork;
    if (!w) return;
    const form = e.target;
    const code = String(form.code ? form.code.value : '').trim();
    const evidence = form.evidence.value.trim();
    const btn = $('claimBtn');
    if (!code && evidence.length < 10) {
      showToast('没有口令的话，请提供更具体的创作证据（至少 10 个字）', undefined, 'err');
      form.evidence.focus(); return;
    }
    // 暗号认领一件还没上线的作品：让作者自己选上线时间（2026-12-15），取消就不提交
    let claimPublishAt;
    if (code) {
      const pick = await pickClaimPublishTiming(code, w.id);
      if (pick.canceled) return;
      claimPublishAt = pick.claimPublishAt;
    }
    btn.disabled = true; btn.textContent = code ? '认领中…' : '提交中…';
    try {
      const body = { code, evidence, contact: form.contact.value.trim() };
      if (claimPublishAt !== undefined) body.claimPublishAt = claimPublishAt;
      const res = await fetch('/api/works/' + w.id + '/claim', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(data.error || '提交失败', undefined, 'err'); return; }
      // 填对口令：服务端当场归属（data.claimed），不用等审核
      if (data.claimed) {
        state.myClaims.push({ workId: w.id, status: 'approved', createdAt: new Date().toISOString() });
        hideModal(claimModal);
        showToast('认领成功，作品已归到你名下'
          + (data.scheduledAt ? '，已按你选的时间定时上线' : '')
          + (data.bonusPoints ? `，另有 ${data.bonusPoints} 盏暗号认领额外奖励到账` : ''), undefined, 'ok');
        openWork(w.id, false); // 刷新详情：认领入口消失、管理条出现
        return;
      }
      state.myClaims.push({ workId: w.id, status: 'pending', createdAt: new Date().toISOString() });
      hideModal(claimModal);
      showToast('已提交，管理员审核通过后作品就归你了', undefined, 'ok');
      openWork(w.id, false); // 刷新认领入口为「审核中」
    } catch { showToast('提交失败，请检查网络', undefined, 'err'); }
    finally { btn.disabled = false; syncClaimBtn(); }
  });

  // 用暗号直接认领：数据看板空状态点「认领」进来的入口。作者手里只有站长发的暗号，
  // 不用先在站内翻到那件作品——填对暗号服务端自己找作品，当场归属，不用等审核。
  // openClaimByCode 是顶层函数（openStats 的空状态也会调它），这里只做弹窗绑定。
  const claimByCodeModal = $('claimByCodeModal');
  const claimByCodeForm = $('claimByCodeForm');
  if (claimByCodeModal) {
    $('closeClaimByCode').onclick = () => hideModal(claimByCodeModal);
    bindMaskClose(claimByCodeModal, () => $('closeClaimByCode').click());
    claimByCodeForm.addEventListener('submit', async e => {
      e.preventDefault();
      const code = String(claimByCodeForm.code.value || '').trim();
      if (!code) { showToast('请填写站长发你的认领暗号', undefined, 'err'); claimByCodeForm.code.focus(); return; }
      // 暗号认领一件还没上线的作品：让作者自己选上线时间（2026-12-15），取消就不提交
      const pick = await pickClaimPublishTiming(code, '');
      if (pick.canceled) return;
      const btn = $('claimByCodeBtn');
      btn.disabled = true; btn.textContent = '认领中…';
      try {
        const body = { code };
        if (pick.claimPublishAt !== undefined) body.claimPublishAt = pick.claimPublishAt;
        const res = await fetch('/api/claim/by-code', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(data.error || '认领失败，请稍后再试', 6000, 'err'); return; }
        hideModal(claimByCodeModal);
        // 一个暗号可能覆盖同一位作者的几件作品（一次收录一批），服务端整批归属，
        // 这里要说清「哪几件归了你」，别只报第一件的名字让人以为漏了。
        const titles = (Array.isArray(data.titles) && data.titles.length) ? data.titles : [data.title || '作品'];
        const many = titles.length > 1;
        const head = many
          ? titles.slice(0, 2).map(t => `「${t}」`).join('')
            + (titles.length > 2 ? ` 等 ${titles.length} 件` : '') + '作品已认领成功，全部归到你名下'
          : `「${titles[0]}」认领成功，作品已归到你名下`;
        showToast(head + (data.scheduledAt ? '，已按你选的时间定时上线' : '')
          + (data.bonusPoints ? `，另有 ${data.bonusPoints} 盏暗号认领额外奖励到账` : ''),
          many ? 8000 : undefined, 'ok');
        loadMe();            // 顶部「我的作品」计数等跟着刷新
        openStats('data');   // 重开数据看板：刚认领的作品数据当场就能看见
      } catch { showToast('提交失败，请检查网络', undefined, 'err'); }
      finally { btn.disabled = false; btn.textContent = '用暗号立即认领'; }
    });
  }

  // 屏蔽这个作品：加入本人的屏蔽列表，列表/榜单/精选里立刻消失
  // 两个较新的按钮加存在性守卫：旧缓存 HTML 里可能没有，缺失就跳过，
  // 别让 TypeError 把后面的评论区绑定全部带崩
  const blockWorkBtn = $('blockWork');
  if (blockWorkBtn) blockWorkBtn.onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    if (!state.user) { openAuth('login'); return; }
    const res = await fetch(`/api/works/${w.id}/block`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || '操作失败', undefined, 'err'); return; }
    state.blocked = Array.isArray(data.blocked) ? data.blocked : state.blocked;
    renderAuthBox();
    hideModal(detailModal);
    // 就地移除被屏蔽作品的卡片，避免整页重载把已加载的分页清空
    document.querySelectorAll(`.card[data-id="${w.id}"], .work-row[data-id="${w.id}"]`).forEach(el => el.remove());
    const cnt = $('workCount');
    const cur = parseInt((cnt.textContent.match(/\d+/) || [0])[0], 10) || 0;
    if (cur > 0) cnt.textContent = `共 ${cur - 1} 件`;
    // 回到上一页（首页/榜单/作者页），由 popstate 触发；列表 DOM 已更新，不再重载
    leaveDetailNav(true);
    showToast('已屏蔽，可在「我的主页 → 屏蔽管理」里恢复', undefined, 'ok');
  };

  // 竖排胶囊列的「屏蔽」（2026-11-19）：直接委托给上面那颗底部按钮——
  // 确认、请求、关弹窗、摘卡、退回上一页全部同一条路，不另写一份逻辑
  const detailBlockBtn = $('detailBlock');
  if (detailBlockBtn) detailBlockBtn.onclick = () => { if (blockWorkBtn) blockWorkBtn.click(); };
  // 竖排胶囊列的「投诉」：只是替用户按一下底部的「投诉」，弹的还是同一个表单，不另起一套逻辑
  const detailReportBtn = $('detailReport');
  if (detailReportBtn) detailReportBtn.onclick = () => { const r = $('openReport'); if (r) r.click(); };

  // 拉黑 / 取消拉黑作者：TA 的所有作品都不再展示给我（含以后新发的）
  const blockAuthorBtn = $('blockAuthor');
  if (blockAuthorBtn) blockAuthorBtn.onclick = async () => {
    const w = state.currentWork;
    if (!w || !w.author) return;
    if (!state.user) { openAuth('login'); return; }
    const btn = $('blockAuthor');
    const turningOff = (state.blockedUsers || []).includes(w.author); // 已拉黑 → 本次是恢复
    btn.disabled = true;
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(w.author)}/block`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: !turningOff })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(data.error || '操作失败', undefined, 'err'); return; }
      state.blockedUsers = Array.isArray(data.blockedUsers) ? data.blockedUsers : state.blockedUsers;
      renderAuthBox();
      hideModal(detailModal);
      if (turningOff) {
        showToast('已取消拉黑，该作者的作品恢复显示', undefined, 'ok');
        if (!zmPath().startsWith('/w/')) route();
      } else {
        // 拉黑生效：回到列表页重新渲染（重新带过滤条件），作者的全部作品都会消失
        if (zmPath().startsWith('/w/')) {
          leaveDetailNav(false); // 不保留列表：拉黑后要按新过滤重拉
        } else {
          route();
        }
        showToast(`已拉黑 @${w.author}，TA 的作品不再展示给你，可在「我的主页 → 屏蔽管理」里恢复`);
      }
    } catch { showToast('操作失败，请稍后再试', undefined, 'err'); }
    finally { btn.disabled = false; }
  };

  $('commentReplyCancel').onclick = () => { cancelReply(); $('commentInput').focus(); };

  // 评论列表内的「回复 / 删除」（事件委托，列表重渲染也不用重新绑定）
  $('commentList').addEventListener('click', async e => {
    const del = e.target.closest('.comment-del');
    if (del) {
      const item = del.closest('[data-id]');
      if (!confirm('确定删除这条吗？它下面的回复会一起删除')) return;
      const res = await fetch('/api/comments/' + item.dataset.id, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(data.error || '删除失败', undefined, 'err'); return; }
      const w = state.currentWork;
      if (w) {
        const draft = $('commentInput').value;
        await loadComments(w.id);
        $('commentInput').value = draft;
        paintCommentCount(w.id, $('commentList').querySelectorAll('[data-id]').length);
      }
      showToast(data.removed > 1 ? `已删除，含 ${data.removed - 1} 条回复` : '已删除', undefined, 'ok');
      return;
    }
    const rep = e.target.closest('.comment-reply');
    if (rep) startReply(rep.dataset.reply, rep.dataset.rid);
  });

  // 发表评论 / 提问（登录或匿名均可）
  $('commentSend').onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    const input = $('commentInput');
    const text = input.value.trim();
    if (!text) { showToast('先写点内容再发送吧'); return; }
    if (!state.user && text.length < 2) { showToast('至少写 2 个字吧'); return; }

    const payload = { text, kind: state.replyTo ? 'comment' : state.commentKind };
    // 「仅作者可见」（2026-12-03）：勾选框常驻，但服务端只认登录账号。
    // 游客即使绕过 change 拦截也在这里挡住，别静默发出一条公开评论让人误会。
    const privCb = $('commentPriv');
    if (!state.replyTo && privCb && privCb.checked) {
      if (!state.user) { showToast('登录后才能设置「仅作者可见」', undefined, 'err'); return; }
      payload.priv = true;
    }
    if (state.replyTo) {
      payload.parentId = state.replyTo.rootId;
      payload.replyToId = state.replyTo.targetId;
    }
    const nick = $('commentNickname');
    if (!state.user && nick && nick.value.trim()) {
      payload.nickname = nick.value.trim();
      localStorage.setItem('cmtNick', nick.value.trim());
    }

    const btn = $('commentSend');
    btn.disabled = true;
    btn.textContent = '发送中…';
    try {
      const res = await fetch(`/api/works/${w.id}/comments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        // 2026-12-22 备案合规：作品评论已挂实名闸门，匿名通道关闭。403 needPhone 按是否登录分流引导
        if (res.status === 403 && data && data.needPhone) {
          if (data.needLogin) { showToast('评论前请先登录，登录后验证一次手机号即可', undefined, 'err'); openAuth('login'); }
          else { showToast('评论前先核验一次手机号，验完再点发送', undefined, 'err'); showBindModal('评论前请验证一次手机号，仅用于身份核验、加密保存，验证一次永久有效。'); }
          return;
        }
        throw new Error(data.error || '发送失败');
      }
      input.value = '';
      const cb = $('commentPriv');
      if (cb) cb.checked = false;
      cancelReply();
      // 重拉列表：提问要按「未回答置顶」重新排序，回复要挂到对应楼层
      await loadComments(w.id);
      paintCommentCount(w.id, $('commentList').querySelectorAll('[data-id]').length);
      const SENT_TOAST = { question: '提问已发布，等作者来答', bug: '反馈已发布，等作者处理', sug: '建议已发布，感谢反馈' };
      showToast(SENT_TOAST[payload.kind] || '已发布', undefined, 'ok');
    } catch (err) {
      showToast(err.message, undefined, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '发送';
    }
  };
  $('commentInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('commentSend').click();
  });

  // 编辑 / 删除自己的作品
  $('detailStarSync').onclick = () => openStarSync();
  // 推荐位入口：和发布菜单里的 promoBtn 同一条链路（openRedeem：直接进 /promote，未登录也能先看效果；路由切换会顺手关掉详情弹窗）
  const ownerPromoBtn = $('ownerPromoBtn');
  if (ownerPromoBtn) ownerPromoBtn.onclick = () => openRedeem();
  $('editWork').onclick = () => {
    const w = state.currentWork;
    if (!w) return;
    if (w.adminEdit === true && !w.owned) return openAdminEdit(w);
    if (editWorkFn) editWorkFn(w);
  };
  $('toggleHide').onclick = async () => {
    const w = state.currentWork;
    if (!w) return;
    const hiding = !w.hidden;
    if (hiding && !confirm(`确定下架「${w.title}」吗？下架后别人看不到，只有你自己能看；数据保留，随时可重新上架。`)) return;
    try {
      const res = await fetch(`/api/works/${w.id}/visibility`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hidden: hiding })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(d.error || '操作失败', undefined, 'err'); return; }
      showToast(d.hidden ? '已下架 · 现在只有你自己能看到' : '已重新上架，作品恢复公开', undefined, 'ok');
      openWork(w.id, false); // 重新拉取并刷新弹窗内容（按钮文案 + 横幅）
    } catch { showToast('网络异常，请稍后再试', undefined, 'err'); }
  };

  $('delWork').onclick = async () => {
    const w = state.currentWork;
    if (!w || !confirm(`确定删除「${w.title}」吗？删除后不可恢复。`)) return;
    const res = await fetch('/api/works/' + w.id, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || '删除失败', undefined, 'err'); return; }
    hideModal(detailModal);
    showToast('作品已删除', undefined, 'ok');
    route();
  };

  // 站长视角「点亮一天」（2026-12-23）：未点亮 → POST 免费挂到首页「梦友推荐」24 小时（站长代投）；
  // 已点亮 / 排队中再点一下 → DELETE 撤下。成功后只改当前作品的 adminSpotlight 并重画按钮，不整页重开。
  const detailSpotBtn = $('detailSpotBtn');
  if (detailSpotBtn) detailSpotBtn.onclick = async () => {
    const w = state.currentWork;
    if (!w || w.adminEdit !== true || w.owned) return;
    if (detailSpotBtn.dataset.busy === '1') return;
    const cancelling = !!(w.adminSpotlight && w.adminSpotlight.comp);
    detailSpotBtn.dataset.busy = '1';
    detailSpotBtn.disabled = true;
    try {
      const res = await fetch('/api/works/' + encodeURIComponent(w.id) + '/spotlight', {
        method: cancelling ? 'DELETE' : 'POST'
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(d.error || '操作失败，请稍后再试', undefined, 'err'); return; }
      w.adminSpotlight = d.spotlight || null;
      if (cancelling) showToast('已撤下「梦友推荐」点亮', undefined, 'ok');
      else if (d.queued) showToast(`梦友推荐五席已满，已加入排队（第 ${d.queuePos || 1} 位），空出后点亮 24 小时`, undefined, 'ok');
      else showToast('已点亮：首页「梦友推荐」展示 24 小时', undefined, 'ok');
    } catch { showToast('网络异常，请稍后再试', undefined, 'err'); } finally {
      delete detailSpotBtn.dataset.busy;
      paintDetailSpotBtn(w);
    }
  };

  // 站长视角「站长代投 · 选位置/城市」（2026-12-29）：自选推荐位 + 城市 / 省份 / 海外定点投放，
  // 与后台「＋站长代投」共用 createCompPromo，不扣灯火、不占作者名额，弹窗模板懒注入。
  let dcmBound = false;
  let dcmState = null;
  const dcmNum = n => (Number(n) || 0).toLocaleString('zh-CN');
  const dcmMsgShow = (html, ok) => {
    const el = $('dcmMsg');
    if (!el) return;
    el.style.display = '';
    el.className = 'dcm-msg' + (ok ? ' is-ok' : '');
    el.innerHTML = html;
  };
  const dcmRender = () => {
    const box = $('dcmContent');
    if (!box || !dcmState) return;
    const d = dcmState.data;
    const slots = Array.isArray(d.slots) ? d.slots : [];
    const geoGroups = Array.isArray((d.geo || {}).groups) ? d.geo.groups : [];
    const curSlot = slots.find(s => s.key === dcmState.slot) || slots[0] || {};
    const geoKeys = dcmState.geoKeys;
    const geoNames = [];
    geoGroups.forEach(g => (g.items || []).forEach(it => { if (geoKeys.includes(it.key)) geoNames.push(it.label); }));
    const active = Array.isArray(d.active) ? d.active : [];
    const chipHtml = (key, label, visitors) => {
      const on = key ? geoKeys.includes(key) : geoKeys.length === 0;
      return `<button type="button" class="geo-chip${on ? ' is-on' : ''}${key ? '' : ' geo-chip-all'}" data-dcmgeo="${escapeHtml(key)}" aria-pressed="${on}">
          <span class="gch-top"><b>${escapeHtml(label)}</b>${on ? '<i class="gch-on">✓</i>' : ''}</span>
          ${key ? `<small>近30天 <b>${dcmNum(visitors)}</b> 次访问</small>` : ''}
        </button>`;
    };
    const prioText = {
      user: '让位买家单：这个位有作者买的单时先让买家上',
      tie: '齐平随机：和买家单一起随机，各家机会均等',
      owner: '优先这条：压过买家单先展示'
    };
    box.innerHTML = `
      ${active.length ? `<div class="dcm-sec">
        <label>这件作品当前的站长代投</label>
        <div class="dcm-active">${active.map(a => `<div class="dcm-active-row">
          <span><b>${escapeHtml(a.slotName || a.slot)}</b>${a.status === 'queued' ? ' · 排队中' : ' · 在投'}${a.geo ? ` · 定点 ${escapeHtml(a.geo)}` : ''}${a.status === 'active' && a.endsAt ? ` · 最迟 ${new Date(a.endsAt).toLocaleDateString('zh-CN')} 下线` : ''}</span>
          <button type="button" class="dcm-cancel" data-dcmcancel="${escapeHtml(a.slot)}">撤下</button>
        </div>`).join('')}</div>
      </div>` : ''}
      <div class="dcm-sec">
        <label>投放位置 <small>选一个位置，不扣灯火、不占作者名额</small></label>
        <div class="os-picker dcm-slots">${slots.map(s => `
          <label class="os-opt"><input type="radio" name="dcmSlot" value="${escapeHtml(s.key)}"${s.key === curSlot.key ? ' checked' : ''} /><span>${escapeHtml(s.name || s.key)}</span></label>`).join('')}</div>
        ${curSlot.where ? `<p class="geo-source">${escapeHtml(curSlot.where)}</p>` : ''}
      </div>
      ${geoGroups.length ? `<div class="dcm-sec">
        <label>投给哪个城市 / 地区 <small>${geoNames.length ? `已选 ${geoNames.length} 个：${escapeHtml(geoNames.join('、'))}（并集）` : '不选 = 全站访客；可多选，命中任一即展示'}</small></label>
        <div class="geo-all-row">${chipHtml('', '不限地区', (d.geo || {}).totalVisitors || 0)}</div>
        <div class="geo-groups">${geoGroups.map(g => `<div class="geo-group geo-group-${escapeHtml(g.type || '')}">
          <div class="geo-group-name">${escapeHtml(g.name || '')}</div>
          <div class="geo-group-chips">${(g.items || []).map(it => chipHtml(it.key, it.label, it.visitors)).join('')}</div>
        </div>`).join('')}</div>
        <p class="geo-source">按访问 IP 归属地识别（查不到地区的访客不会看到），近 30 天访问次数每 10 分钟自动更新${(d.geo || {}).updatedAt ? ' · ' + escapeHtml(d.geo.updatedAt) : ''}。</p>
      </div>` : ''}
      <div class="dcm-sec">
        <label>挂几天 <small>${curSlot.fixedDays ? '这个位固定 1 天' : '1-30 天，从真正开始展示算（排队等待不算）'}</small></label>
        <input type="number" class="dcm-days" id="dcmDays" min="1" max="30" value="${curSlot.fixedDays || 7}"${curSlot.fixedDays ? ' disabled' : ''} />
      </div>
      <div class="dcm-sec">
        <label>展示优先级 <small id="dcmPrioHint">${escapeHtml(prioText[dcmState.prio] || prioText.tie)}</small></label>
        <div class="os-picker">
          <label class="os-opt"><input type="radio" name="dcmPrio" value="user"${dcmState.prio === 'user' ? ' checked' : ''} /><span>让位买家单</span></label>
          <label class="os-opt"><input type="radio" name="dcmPrio" value="tie"${dcmState.prio === 'tie' ? ' checked' : ''} /><span>齐平随机</span></label>
          <label class="os-opt"><input type="radio" name="dcmPrio" value="owner"${dcmState.prio === 'owner' ? ' checked' : ''} /><span>优先这条</span></label>
        </div>
      </div>
      <div class="dcm-foot"><button type="button" class="btn btn-primary" id="dcmSubmit">挂上去</button></div>
    `;
  };
  const detailCompBtn = $('detailCompBtn');
  if (detailCompBtn) detailCompBtn.onclick = async () => {
    const w = state.currentWork;
    if (!w || w.adminEdit !== true || w.owned) return;
    const m = $('detailCompModal');
    if (!m) return;
    if (!dcmBound) {
      dcmBound = true;
      const close = () => hideModal(m);
      $('dcmClose').onclick = close;
      bindMaskClose(m, close);
      $('dcmContent').addEventListener('change', e => {
        if (!dcmState) return;
        if (e.target.name === 'dcmSlot') { dcmState.slot = e.target.value; dcmRender(); }
        else if (e.target.name === 'dcmPrio') {
          dcmState.prio = e.target.value;
          const hint = $('dcmPrioHint');
          if (hint) hint.textContent = ({
            user: '让位买家单：这个位有作者买的单时先让买家上',
            tie: '齐平随机：和买家单一起随机，各家机会均等',
            owner: '优先这条：压过买家单先展示'
          })[dcmState.prio] || '';
        }
      });
      $('dcmContent').addEventListener('click', async e => {
        if (!dcmState) return;
        const chip = e.target.closest('[data-dcmgeo]');
        if (chip) {
          const key = chip.dataset.dcmgeo;
          if (!key) dcmState.geoKeys = [];
          else {
            const i = dcmState.geoKeys.indexOf(key);
            if (i >= 0) dcmState.geoKeys.splice(i, 1);
            else dcmState.geoKeys.push(key);
          }
          dcmRender();
          return;
        }
        const cancelBtn = e.target.closest('[data-dcmcancel]');
        if (cancelBtn) {
          if (!confirm('确定撤下这条站长代投吗？撤下后前台立即不再展示。')) return;
          cancelBtn.disabled = true;
          try {
            const res = await fetch('/api/works/' + encodeURIComponent(dcmState.workId) + '/comp', {
              method: 'DELETE', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ slot: cancelBtn.dataset.dcmcancel })
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok || !d.ok) { dcmMsgShow(escapeHtml(d.error || '撤下失败')); return; }
            dcmState.data = d.options || dcmState.data;
            if (state.currentWork && state.currentWork.id === dcmState.workId) {
              state.currentWork.adminSpotlight = d.spotlight || null;
              paintDetailSpotBtn(state.currentWork);
            }
            dcmMsgShow('已撤下这条站长代投', true);
            dcmRender();
            showToast('已撤下站长代投', undefined, 'ok');
          } catch { dcmMsgShow('网络异常，请稍后再试'); }
          return;
        }
        if (e.target.id === 'dcmSubmit') {
          const btn = e.target;
          if (btn.disabled) return;
          const slots = Array.isArray(dcmState.data.slots) ? dcmState.data.slots : [];
          const cur = slots.find(s => s.key === dcmState.slot) || {};
          const days = cur.fixedDays || Math.round(Number(($('dcmDays') || {}).value));
          if (!(days >= 1) || days > 30) { dcmMsgShow('天数填 1-30 之间的整数'); return; }
          btn.disabled = true;
          btn.textContent = '提交中…';
          try {
            const res = await fetch('/api/works/' + encodeURIComponent(dcmState.workId) + '/comp', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ slot: dcmState.slot, days, prio: dcmState.prio, geo: dcmState.geoKeys })
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok || !d.ok) { dcmMsgShow(escapeHtml(d.error || '代投失败')); return; }
            dcmState.data = d.options || dcmState.data;
            if (state.currentWork && state.currentWork.id === dcmState.workId) {
              state.currentWork.adminSpotlight = d.spotlight || null;
              paintDetailSpotBtn(state.currentWork);
            }
            const geoLabel = d.geo && d.geo.label ? `，定点 ${d.geo.label}` : '，全部访客';
            const tip = d.queued
              ? `已加入「${escapeHtml(cur.name || dcmState.slot)}」排队（第 ${d.queuePos || 1} 位）${escapeHtml(geoLabel)}，轮到后开始计时`
              : `已挂到「${escapeHtml(cur.name || dcmState.slot)}」${escapeHtml(geoLabel)}，最多展示 ${days} 天`;
            dcmMsgShow(tip, true);
            dcmRender();
            showToast(d.queued ? '已加入代投排队' : '站长代投已挂上', undefined, 'ok');
            if (typeof notifyAds === 'function') notifyAds();
          } catch { dcmMsgShow('网络异常，请稍后再试'); }
          finally {
            const again = $('dcmSubmit');
            if (again) { again.disabled = false; again.textContent = '挂上去'; }
          }
        }
      });
    }
    $('dcmWork').textContent = `作品：${w.title || w.id} · 不扣作者灯火，不占作者投放名额`;
    $('dcmMsg').style.display = 'none';
    $('dcmContent').innerHTML = '加载中…';
    showModal(m);
    dcmState = { workId: w.id, data: null, slot: 'spotlight', geoKeys: [], prio: 'tie' };
    try {
      const res = await fetch('/api/works/' + encodeURIComponent(w.id) + '/comp-options', { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) { $('dcmContent').innerHTML = `<div class="dcm-msg">${escapeHtml(d.error || '加载失败')}</div>`; return; }
      dcmState.data = d;
      dcmState.slot = (d.slots || []).some(s => s.key === 'spotlight') ? 'spotlight' : ((d.slots || [])[0] || {}).key || '';
      dcmRender();
    } catch { $('dcmContent').innerHTML = '<div class="dcm-msg">网络异常，请稍后再试</div>'; }
  };

  // 站长视角「复制认领链接」（2026-12-24）：未归属作品一键复制 /w/<id>?c=<暗号> 发给作者；
  // 没设暗号时服务端现场生成一次性暗号（≤10 位、全局不撞号）并落盘，再返回完整链接。
  const detailClaimLinkBtn = $('detailClaimLinkBtn');
  if (detailClaimLinkBtn) detailClaimLinkBtn.onclick = async () => {
    const w = state.currentWork;
    if (!w || w.adminEdit !== true || w.claimed) return;
    if (detailClaimLinkBtn.dataset.busy === '1') return;
    detailClaimLinkBtn.dataset.busy = '1';
    detailClaimLinkBtn.disabled = true;
    try {
      const res = await fetch('/api/works/' + encodeURIComponent(w.id) + '/claim-link', { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok || !d.code) return showToast(d.error || '生成认领链接失败', undefined, 'err');
      const link = location.origin + (d.url || ('/w/' + encodeURIComponent(w.id) + '?c=' + encodeURIComponent(d.code)));
      let copied = false;
      try { await navigator.clipboard.writeText(link); copied = true; } catch { /* 老浏览器 / 无权限走兜底 */ }
      if (!copied) {
        const ta = document.createElement('textarea');
        ta.value = link; document.body.appendChild(ta); ta.select();
        try { copied = document.execCommand('copy'); } catch (_) {}
        ta.remove();
      }
      w.claimCodeOn = true;
      if (copied) showToast((d.created ? '已生成暗号并复制认领链接' : '认领链接已复制') + '，发给作者打开即可一键认领', undefined, 'ok');
      else prompt('自动复制没成功，请手动复制这条认领链接：', link);
    } catch { showToast('网络异常，请稍后再试', undefined, 'err'); } finally {
      delete detailClaimLinkBtn.dataset.busy;
      detailClaimLinkBtn.disabled = false;
    }
  };

  $('reportForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('reportBtn');
    btn.disabled = true; btn.textContent = '提交中...';
    try {
      const res = await fetch(`/api/works/${state.currentWork.id}/report`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData($('reportForm'))))
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '提交失败');
      hideModal(reportModal);
      hideModal(detailModal);
      $('reportForm').reset();
      showToast(data.message || '投诉已提交', undefined, 'err');
    } catch (err) {
      showToast(err.message, undefined, 'err');
    } finally {
      btn.disabled = false; btn.textContent = '提交投诉';
    }
  });
}

// ---------- 已屏蔽作品 ----------
// ---------- 造梦酒馆 ----------
// 「你有什么想法，让大家实现吗」：一句话发想法 → 别人点「我也想要」→ 创作者认领 → 做完挂作品
// 列表展示见下方「合流时间线」：想法与闲聊一行一条混排，不再分版块、不再按热度切 tab