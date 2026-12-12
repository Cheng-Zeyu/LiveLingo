/* LiveLingo – content script: translates the page in place and keeps it translated as it changes. */
(() => {
  if (window.__liveLingoLoaded) return;
  window.__liveLingoLoaded = true;

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'CODE', 'KBD', 'SAMP', 'VAR',
    'TEXTAREA', 'SVG', 'MATH', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED']);
  const ATTRS = ['placeholder', 'title', 'alt', 'aria-label'];
  const UI_ID = 'livelingo-ui-host';

  const state = {
    active: false,
    settings: null,
    sl: 'auto',
    tl: 'en',
    generation: 0,            // bumps on every restart, so stale responses are ignored
    pending: 0
  };

  // node -> { orig, shown }
  const textInfo = new Map();
  // element -> { attrName: { orig, shown } }
  const attrInfo = new Map();
  // img -> { src, srcset, sizes, shown }
  const imgInfo = new Map();

  const send = msg => new Promise(resolve => {
    try {
      chrome.runtime.sendMessage(msg, res => {
        if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
        else resolve(res || {});
      });
    } catch (e) { resolve({ error: String(e) }); }
  });

  /* ------------------------------------------------------------ */
  /* Filters                                                       */
  /* ------------------------------------------------------------ */

  const meaningful = s => /\p{L}/u.test(s);

  // Only the visible label of button-like inputs may be translated. The value of any field the
  // user can type in or choose from (text inputs, textareas, selects, options) must never change.
  const isButtonInput = el => el && el.tagName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type);

  // Remember what the user typed, so pages that echo it elsewhere (live previews, chips,
  // "Hello, <name>" greetings, character counters) don't get it translated either.
  const typed = new Set();
  function rememberTyped(e) {
    const el = e.target;
    let v = '';
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) v = el.value;
    else if (el && el.isContentEditable) v = el.innerText;
    for (const part of String(v || '').split(/\n+/)) {
      const t = part.trim();
      if (t) typed.add(t);
    }
    if (typed.size > 500) typed.delete(typed.values().next().value);
  }
  document.addEventListener('input', rememberTyped, true);
  document.addEventListener('change', rememberTyped, true);
  const isTyped = core => {
    if (typed.has(core)) return true;
    for (const t of typed) if (t.length >= 4 && t.length >= core.length * 0.3 && core.includes(t)) return true;
    return false;
  };

  function skipElement(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (SKIP_TAGS.has(e.tagName)) return true;
      if (e.id === UI_ID) return true;
      if (e.isContentEditable) return true;
      if (e.getAttribute('translate') === 'no' || e.classList.contains('notranslate')) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------ */
  /* Translation engines                                           */
  /* ------------------------------------------------------------ */

  let builtinTranslator = null, builtinKey = '';
  async function builtinTranslate(texts) {
    if (!('Translator' in self)) throw new Error('Built-in Translator API not available in this Chrome');
    let src = state.sl;
    if (src === 'auto') {
      src = document.documentElement.lang || '';
      if ('LanguageDetector' in self) {
        try {
          const det = await LanguageDetector.create();
          const r = await det.detect(texts.slice(0, 20).join(' ').slice(0, 2000));
          if (r && r[0]) src = r[0].detectedLanguage;
        } catch (e) {}
      }
    }
    const s = (TL_findLang(src) || { builtin: 'en' }).builtin;
    const t = (TL_findLang(state.tl) || { builtin: state.tl }).builtin;
    if (s === t) return texts.slice();
    const key = s + '>' + t;
    if (!builtinTranslator || builtinKey !== key) {
      builtinTranslator = await Translator.create({ sourceLanguage: s, targetLanguage: t });
      builtinKey = key;
    }
    return Promise.all(texts.map(x => builtinTranslator.translate(x).catch(() => null)));
  }

  async function translateTexts(texts) {
    if (state.settings && state.settings.engine === 'builtin') {
      // The user chose on-device only: never fall back to an online service.
      try { return await builtinTranslate(texts); }
      catch (e) {
        console.warn('[LiveLingo] on-device translation unavailable:', e.message);
        showNotice('On-device translation isn\u2019t available here. Choose Google Translate in the LiveLingo menu to translate this page.');
        return texts.map(() => null);
      }
    }
    const res = await send({ type: 'translate', texts, sl: state.sl, tl: state.tl });
    if (res.error) { console.warn('[LiveLingo]', res.error); return texts.map(() => null); }
    return res.translations;
  }

  /* ------------------------------------------------------------ */
  /* Work queue (batched)                                          */
  /* ------------------------------------------------------------ */

  // Items: { kind: 'text', node } | { kind: 'attr', el, name }
  let queue = [];
  let flushTimer = null;

  function enqueue(item) {
    queue.push(item);
    if (!flushTimer) flushTimer = setTimeout(flush, 40);
  }

  async function flush() {
    flushTimer = null;
    if (!queue.length || !state.active) { queue = []; return; }
    const items = queue; queue = [];
    const gen = state.generation;

    const unique = new Map(); // text -> [items]
    for (const it of items) {
      const src = it.kind === 'text' ? sourceOfText(it.node) : sourceOfAttr(it.el, it.name);
      if (src == null) continue;
      const core = src.trim();
      if (!core || !meaningful(core)) continue;
      if (isTyped(core)) continue;                       // the user's own words stay as typed
      it.src = src; it.core = core;
      if (!unique.has(core)) unique.set(core, []);
      unique.get(core).push(it);
    }
    const texts = [...unique.keys()];
    for (let i = 0; i < texts.length; i += 120) {
      const chunk = texts.slice(i, i + 120);
      setBusy(+1);
      const tr = await translateTexts(chunk);
      setBusy(-1);
      if (gen !== state.generation || !state.active) return;
      chunk.forEach((t, j) => {
        const out = tr[j];
        if (out == null) return;
        for (const it of unique.get(t)) {
          if (it.kind === 'text') applyText(it.node, it.src, out);
          else applyAttr(it.el, it.name, it.src, out);
        }
      });
    }
  }

  function sourceOfText(node) {
    if (!node.isConnected) return null;
    const info = textInfo.get(node);
    if (info && node.nodeValue === info.shown) return info.orig; // already ours
    return node.nodeValue;                                       // new / page changed it
  }

  function sourceOfAttr(el, name) {
    if (!el.isConnected) return null;
    if (name === 'value' && !isButtonInput(el)) return null;
    const cur = name === 'value' ? el.value : el.getAttribute(name);
    if (cur == null) return null;
    const rec = attrInfo.get(el)?.[name];
    if (rec && cur === rec.shown) return rec.orig;
    return cur;
  }

  function keepSpacing(src, translated) {
    const lead = src.match(/^\s*/)[0], trail = src.match(/\s*$/)[0];
    return lead + translated.trim() + trail;
  }

  function applyText(node, src, translated) {
    if (!node.isConnected) return;
    const shown = keepSpacing(src, translated);
    textInfo.set(node, { orig: src, shown });
    if (node.nodeValue !== shown) node.nodeValue = shown;
  }

  function applyAttr(el, name, src, translated) {
    if (!el.isConnected) return;
    if (name === 'value' && !isButtonInput(el)) return;
    const shown = translated.trim();
    let rec = attrInfo.get(el);
    if (!rec) { rec = {}; attrInfo.set(el, rec); }
    rec[name] = { orig: src, shown };
    if (name === 'value') el.value = shown; else el.setAttribute(name, shown);
  }

  /* ------------------------------------------------------------ */
  /* Lazy scanning: translate what is (nearly) on screen first     */
  /* ------------------------------------------------------------ */

  const waiting = new Map(); // observed element -> Set(items)
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const set = waiting.get(e.target);
      waiting.delete(e.target);
      io.unobserve(e.target);
      if (set) for (const it of set) enqueue(it);
      if (imgWaiting.has(e.target)) { imgWaiting.delete(e.target); processImage(e.target); }
    }
  }, { rootMargin: '600px 0px 600px 0px' });

  function watchTarget(el) {
    // <option> elements never "intersect" — watch their <select> instead.
    const sel = el.closest && el.closest('select, datalist');
    if (sel) return sel.tagName === 'DATALIST' ? null : sel;
    return el;
  }

  function schedule(item, el) {
    if (!el || el.closest('head')) { enqueue(item); return; }   // <title> etc. are never "visible"
    const target = watchTarget(el);
    if (!target) { enqueue(item); return; }
    let set = waiting.get(target);
    if (!set) { set = new Set(); waiting.set(target, set); io.observe(target); }
    set.add(item);
  }

  function scan(root) {
    if (!root) return;
    if (root.nodeType === 3) { scanText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    const rootEl = root.nodeType === 1 ? root : null;
    if (rootEl && skipElement(rootEl)) return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (n.nodeType === 1) {
          if (SKIP_TAGS.has(n.tagName) || n.id === UI_ID || n.isContentEditable ||
              n.getAttribute('translate') === 'no' || n.classList.contains('notranslate')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_SKIP;
        }
        return meaningful(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    let n;
    while ((n = walker.nextNode())) schedule({ kind: 'text', node: n }, n.parentElement);

    // Open shadow roots (web components)
    const els = rootEl ? [rootEl, ...rootEl.querySelectorAll('*')] : root.querySelectorAll('*');
    for (const el of els) {
      if (el.shadowRoot) { scan(el.shadowRoot); observeRoot(el.shadowRoot); }
    }

    if (state.settings.translateAttributes) scanAttributes(rootEl || root);
    if (state.settings.translateImages) scanImages(rootEl || root);
  }

  function scanText(node) {
    const p = node.parentElement;
    if (!p || skipElement(p) || !meaningful(node.nodeValue)) return;
    schedule({ kind: 'text', node }, p);
  }

  function scanAttributes(root) {
    const sel = ATTRS.map(a => `[${a}]`).join(',') + ',input[type=button],input[type=submit],input[type=reset]';
    const list = root.querySelectorAll ? [...root.querySelectorAll(sel)] : [];
    if (root.nodeType === 1 && root.matches(sel)) list.push(root);
    for (const el of list) {
      if (skipElement(el)) continue;
      for (const a of ATTRS) if (el.hasAttribute(a) && meaningful(el.getAttribute(a))) schedule({ kind: 'attr', el, name: a }, el);
      if (isButtonInput(el) && meaningful(el.value)) schedule({ kind: 'attr', el, name: 'value' }, el);
    }
  }

  /* ------------------------------------------------------------ */
  /* Images                                                        */
  /* ------------------------------------------------------------ */

  const imgWaiting = new Set();
  const imgBusy = new WeakSet();

  function scanImages(root) {
    const imgs = root.tagName === 'IMG' ? [root] : root.querySelectorAll ? root.querySelectorAll('img') : [];
    for (const img of imgs) {
      if (imgInfo.has(img) || imgWaiting.has(img) || skipElement(img)) continue;
      imgWaiting.add(img);
      io.observe(img);
    }
  }

  function bigEnough(img) {
    const r = img.getBoundingClientRect();
    return img.naturalWidth >= 80 && img.naturalHeight >= 24 && r.width >= 60 && r.height >= 20;
  }

  async function processImage(img, force = false) {
    if (!state.active && !force) return;
    if (imgBusy.has(img)) return;
    if (!img.complete || !img.naturalWidth) {
      img.addEventListener('load', () => processImage(img, force), { once: true });
      return;
    }
    if (!force && !bigEnough(img)) return;
    const src = img.currentSrc || img.src;
    if (!src || src.startsWith('blob:') || /\.svg(\?|#|$)/i.test(src)) return;
    const prev = imgInfo.get(img);
    if (prev && src === prev.shown) return;

    const gen = state.generation;
    imgBusy.add(img);
    img.classList.add('livelingo-img-busy');
    setBusy(+1);
    try {
      const ocr = await send({ type: 'ocrImage', src, sl: state.sl, pageLang: document.documentElement.lang || navigator.language });
      if (ocr.error) throw new Error(ocr.error);
      if (!ocr.jobId || !ocr.paragraphs.length) return;
      if (gen !== state.generation) { send({ type: 'releaseImage', jobId: ocr.jobId }); return; }
      const tr = await translateTexts(ocr.paragraphs);
      if (gen !== state.generation) { send({ type: 'releaseImage', jobId: ocr.jobId }); return; }
      const out = await send({ type: 'renderImage', jobId: ocr.jobId, translations: tr });
      if (out.error) throw new Error(out.error);
      if (gen !== state.generation || !img.isConnected) return;
      const original = prev || { src: img.getAttribute('src'), srcset: img.getAttribute('srcset'), sizes: img.getAttribute('sizes') };
      imgInfo.set(img, { ...original, shown: out.dataUrl });
      // Keep the rendered size identical
      if (img.hasAttribute('srcset')) img.removeAttribute('srcset');
      img.src = out.dataUrl;
      img.title = img.title || 'Translated by LiveLingo';
    } catch (e) {
      console.debug('[LiveLingo] image skipped:', e.message);
    } finally {
      imgBusy.delete(img);
      img.classList.remove('livelingo-img-busy');
      setBusy(-1);
    }
  }

  function restoreImage(img) {
    const info = imgInfo.get(img);
    if (!info) return;
    if (info.srcset != null) img.setAttribute('srcset', info.srcset);
    if (info.sizes != null) img.setAttribute('sizes', info.sizes);
    if (info.src != null) img.setAttribute('src', info.src); else img.removeAttribute('src');
    if (img.title === 'Translated by LiveLingo') img.removeAttribute('title');
    imgInfo.delete(img);
  }

  /* ------------------------------------------------------------ */
  /* Live updates                                                  */
  /* ------------------------------------------------------------ */

  const observers = [];
  function observeRoot(root) {
    const mo = new MutationObserver(onMutations);
    mo.observe(root, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: [...ATTRS, 'value', 'src', 'srcset']
    });
    observers.push(mo);
  }

  function onMutations(muts) {
    if (!state.active || !state.settings.live) return;
    for (const m of muts) {
      if (m.type === 'childList') {
        for (const n of m.addedNodes) {
          if (n.nodeType === 1 && n.id === UI_ID) continue;
          scan(n);
        }
      } else if (m.type === 'characterData') {
        const info = textInfo.get(m.target);
        if (info && m.target.nodeValue === info.shown) continue; // our own write
        scanText(m.target);
      } else if (m.type === 'attributes') {
        const el = m.target;
        if (el.tagName === 'IMG' && (m.attributeName === 'src' || m.attributeName === 'srcset')) {
          const info = imgInfo.get(el);
          if (info && el.getAttribute('src') === info.shown) continue;
          if (info) imgInfo.delete(el);            // page swapped the image (carousel, lazy-load…)
          if (state.settings.translateImages) { imgWaiting.add(el); io.observe(el); }
          continue;
        }
        if (!state.settings.translateAttributes) continue;
        if (m.attributeName === 'value' && !isButtonInput(el)) continue; // typing in a field (React etc. mirror it here)
        const rec = attrInfo.get(el)?.[m.attributeName];
        const cur = el.getAttribute(m.attributeName);
        if (rec && cur === rec.shown) continue;
        if (cur && meaningful(cur) && !skipElement(el)) enqueue({ kind: 'attr', el, name: m.attributeName });
      }
    }
  }

  /* ------------------------------------------------------------ */
  /* Start / stop                                                  */
  /* ------------------------------------------------------------ */

  async function start(settings) {
    if (state.active) stop(false);
    state.settings = settings || state.settings || (await send({ type: 'getSettings' }));
    if (!state.settings.consent) { send({ type: 'openWelcome' }); return; }
    state.sl = state.settings.sourceLang || 'auto';
    state.tl = state.settings.targetLang || 'en';
    state.active = true;
    state.generation++;
    injectStyles();
    showUI();
    scan(document.body || document.documentElement);
    observeRoot(document.documentElement);
    // Page title too
    if (document.title && meaningful(document.title)) {
      const t = document.querySelector('title');
      if (t && t.firstChild) enqueue({ kind: 'text', node: t.firstChild });
    }
    document.documentElement.setAttribute('data-livelingo', state.tl);
  }

  function stop(hideUi = true) {
    state.active = false;
    state.generation++;
    queue = [];
    observers.splice(0).forEach(o => o.disconnect());
    for (const el of waiting.keys()) io.unobserve(el);
    waiting.clear();
    for (const img of imgWaiting) io.unobserve(img);
    imgWaiting.clear();

    for (const [node, info] of textInfo) if (node.isConnected && node.nodeValue === info.shown) node.nodeValue = info.orig;
    textInfo.clear();
    for (const [el, rec] of attrInfo) for (const [name, r] of Object.entries(rec)) {
      if (!el.isConnected) continue;
      if (name === 'value') { if (el.value === r.shown) el.value = r.orig; }
      else if (el.getAttribute(name) === r.shown) el.setAttribute(name, r.orig);
    }
    attrInfo.clear();
    for (const img of [...imgInfo.keys()]) restoreImage(img);
    document.documentElement.removeAttribute('data-livelingo');
    state.pending = 0;
    if (hideUi) hideUI(); else updateUI();
  }

  /* ------------------------------------------------------------ */
  /* Floating status pill (only in the top frame)                  */
  /* ------------------------------------------------------------ */

  let ui = null;
  function injectStyles() {
    if (document.getElementById('livelingo-style')) return;
    const st = document.createElement('style');
    st.id = 'livelingo-style';
    st.textContent = `
      img.livelingo-img-busy { outline: 2px dashed rgba(66,133,244,.8) !important; outline-offset: -2px; animation: livelingo-pulse 1.2s ease-in-out infinite; }
      @keyframes livelingo-pulse { 50% { outline-color: rgba(66,133,244,.25); } }`;
    (document.head || document.documentElement).appendChild(st);
  }

  function showUI() {
    if (window.top !== window) return;
    if (ui && ui.host.isConnected) { updateUI(); return; }
    const host = document.createElement('div');
    host.id = UI_ID;
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;bottom:calc(16px + env(safe-area-inset-bottom, 0px));right:16px;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .pill{display:flex;align-items:center;gap:8px;font:13px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
          background:#1f2430;color:#fff;border-radius:999px;padding:6px 6px 6px 12px;box-shadow:0 4px 18px rgba(0,0,0,.25);}
        .dot{width:8px;height:8px;border-radius:50%;background:#34c759}
        .busy .dot{background:#4c8bf5;animation:p 1s infinite}
        @keyframes p{50%{opacity:.3}}
        select{font:inherit;background:#2c3342;color:#fff;border:0;border-radius:6px;padding:3px 4px;max-width:150px}
        button{font:inherit;background:#3a4254;color:#fff;border:0;border-radius:999px;padding:4px 10px;cursor:pointer}
        button:hover{background:#4a5468}
        .x{padding:4px 8px}
        @media (max-width: 520px), (hover: none) and (pointer: coarse) {
          .pill{font-size:15px;padding:6px;gap:6px}
          .lbl{display:none}
          select{font-size:16px;max-width:120px;padding:6px}
          button{padding:8px 12px}
          .x{padding:8px 10px}
        }
      </style>
      <div class="pill"><span class="dot"></span><span class="lbl">Translated to</span>
        <select class="to"></select>
        <button class="orig" title="Show original (Alt+T)">Original</button>
        <button class="x" title="Hide">\u2715</button></div>`;
    const sel = root.querySelector('.to');
    for (const l of TL_LANGS) sel.add(new Option(l.name, l.code));
    sel.value = state.tl;
    sel.addEventListener('change', () => (chrome.storage.sync || chrome.storage.local).set({ targetLang: sel.value }));
    root.querySelector('.orig').addEventListener('click', () => {
      if (state.active) stop(false); else start(state.settings);
    });
    root.querySelector('.x').addEventListener('click', () => { host.remove(); });
    document.documentElement.appendChild(host);
    ui = { host, root };
    updateUI();
  }

  let noticeShown = false;
  function showNotice(text) {
    if (noticeShown || !ui) return;
    noticeShown = true;
    const n = document.createElement('div');
    n.textContent = text;
    n.style.cssText = 'margin-bottom:8px;max-width:320px;background:#1f2430;color:#fff;font:13px/1.4 system-ui,sans-serif;padding:10px 12px;border-radius:12px;box-shadow:0 4px 18px rgba(0,0,0,.25)';
    ui.root.prepend(n);
  }

  function hideUI() { if (ui) { ui.host.remove(); ui = null; } }

  function updateUI() {
    if (!ui) return;
    const pill = ui.root.querySelector('.pill');
    pill.classList.toggle('busy', state.pending > 0);
    ui.root.querySelector('.lbl').textContent = !state.active ? 'Original' : state.pending > 0 ? 'Translating to' : 'Translated to';
    ui.root.querySelector('.orig').textContent = state.active ? 'Original' : 'Translate';
    ui.root.querySelector('.to').value = state.tl;
  }

  function setBusy(d) { state.pending = Math.max(0, state.pending + d); updateUI(); }

  /* ------------------------------------------------------------ */
  /* Messages from popup / background                              */
  /* ------------------------------------------------------------ */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.target === 'offscreen') return false;
    switch (msg.type) {
      case 'start': start(msg.settings); sendResponse({ active: true }); break;
      case 'stop': stop(); sendResponse({ active: false }); break;
      case 'toggle': state.active ? stop() : start(msg.settings); sendResponse({ active: state.active }); break;
      case 'status': sendResponse({ active: state.active, tl: state.tl, pending: state.pending, pageLang: document.documentElement.lang || '' }); break;
      case 'settingsChanged': {
        const s = msg.settings, old = state.settings;
        if (state.active && old && (s.targetLang !== old.targetLang || s.sourceLang !== old.sourceLang ||
            s.engine !== old.engine || s.translateImages !== old.translateImages || s.translateAttributes !== old.translateAttributes)) {
          start(s); // re-translate live with the new options
        } else state.settings = s;
        sendResponse({ ok: true });
        break;
      }
      case 'translateImageBySrc': {
        state.settings = state.settings || msg.settings;
        if (!state.active) { state.sl = msg.settings.sourceLang; state.tl = msg.settings.targetLang; }
        const img = [...document.images].find(i => i.currentSrc === msg.src || i.src === msg.src);
        if (!state.settings.consent) send({ type: 'openWelcome' });
        else if (img) { injectStyles(); processImage(img, true); }
        sendResponse({ found: !!img });
        break;
      }
      default: return false;
    }
    return false;
  });

  /* ------------------------------------------------------------ */
  /* Auto-translate on load                                        */
  /* ------------------------------------------------------------ */

  (async () => {
    const s = await send({ type: 'getSettings' });
    if (!s || s.error) return;
    state.settings = s;
    const auto = s.alwaysTranslate || (s.autoSites || []).includes(location.hostname);
    if (!auto) return;
    const pageLang = TL_findLang(document.documentElement.lang);
    const target = TL_findLang(s.targetLang);
    if (pageLang && target && pageLang.code === target.code) return; // already in the target language
    start(s);
  })();
})();
