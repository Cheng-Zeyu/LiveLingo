/* LiveLingo – background service worker
 * - Holds settings
 * - Translates text (Google web endpoint, batched + cached)
 * - Runs the image pipeline: fetch image -> OCR -> render translated image
 *     Chrome: OCR with Tesseract in an offscreen document.
 *     Safari (iPhone/iPad/Mac): OCR with Apple's Vision framework in the native app extension;
 *     this file then runs as a background *page*, so imaging.js can draw on a canvas right here.
 */
if (typeof importScripts === 'function') importScripts('languages.js');   // Chrome service worker

const IS_SAFARI = !chrome.offscreen;            // Safari has no offscreen API (and no service worker here)
const STORE = chrome.storage.sync || chrome.storage.local;
const NATIVE_APP_ID = 'application.id';         // Safari ignores the id and routes to our own extension handler

function sendNative(message) {
  const api = (typeof browser !== 'undefined' && browser.runtime && browser.runtime.sendNativeMessage) ? browser : chrome;
  return new Promise((resolve, reject) => {
    try {
      const r = api.runtime.sendNativeMessage(NATIVE_APP_ID, message, res => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message)); else resolve(res);
      });
      if (r && typeof r.then === 'function') r.then(resolve, reject);   // promise-style browsers
    } catch (e) { reject(e); }
  }).then(res => {
    if (!res) throw new Error('No reply from the LiveLingo app');
    if (res.error) throw new Error(res.error);
    return res;
  });
}

const DEFAULTS = {
  sourceLang: 'auto',
  targetLang: 'en',
  engine: 'google',          // 'google' | 'builtin' (Chrome on-device Translator API, used by the content script)
  translateImages: true,
  live: true,
  translateAttributes: true,
  autoSites: [],             // hostnames that translate automatically on load
  alwaysTranslate: false,    // translate every page automatically
  consent: false             // user accepted the data disclosure (welcome page)
};

async function getSettings() {
  const s = await STORE.get(DEFAULTS);
  return { ...DEFAULTS, ...s };
}

/* ------------------------------------------------------------------ */
/* Text translation                                                    */
/* ------------------------------------------------------------------ */

const cache = new Map();           // key -> translation
const CACHE_MAX = 20000;
function cacheKey(sl, tl, t) { return sl + '|' + tl + '|' + t; }
function cachePut(k, v) {
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(k, v);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function postForm(url, params, tries = 3) {
  const body = new URLSearchParams();
  for (const [k, v] of params) body.append(k, v);
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      let status, text;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body
        });
        status = res.status; text = await res.text();
      } catch (netErr) {
        // Safari can refuse cross-origin requests from an extension page: let the native app make it.
        if (!IS_SAFARI) throw netErr;
        const r = await sendNative({ type: 'fetch', url, body: body.toString() });
        status = r.status; text = r.text;
      }
      if (status === 429 || status >= 500) throw new Error('HTTP ' + status);
      if (status < 200 || status >= 300) throw Object.assign(new Error('HTTP ' + status), { fatal: true });
      return JSON.parse(text);
    } catch (e) {
      lastErr = e;
      if (e.fatal) break;
      await sleep(600 * (i + 1));
    }
  }
  throw lastErr;
}

// One string, robust endpoint.
async function translateOne(text, sl, tl) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}`;
  const data = await postForm(url, [['q', text]]);
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('Unexpected response');
  return data[0].map(seg => (seg && seg[0]) || '').join('');
}

// Many strings in one request. Returns null if the response shape is not what we expect.
async function translateMany(texts, sl, tl) {
  const url = `https://translate.googleapis.com/translate_a/t?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}`;
  const data = await postForm(url, texts.map(t => ['q', t]), 2);
  if (texts.length === 1) {
    if (typeof data === 'string') return [data];
    if (Array.isArray(data) && typeof data[0] === 'string') return [data[0]];
    if (Array.isArray(data) && Array.isArray(data[0]) && typeof data[0][0] === 'string') return [data[0][0]];
    return null;
  }
  if (!Array.isArray(data) || data.length !== texts.length) return null;
  const out = data.map(d => (typeof d === 'string' ? d : Array.isArray(d) && typeof d[0] === 'string' ? d[0] : null));
  return out.every(x => x !== null) ? out : null;
}

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

let batchEndpointWorks = true;

async function translateBatch(texts, sl, tl) {
  const out = new Array(texts.length);
  const todo = [];
  texts.forEach((t, i) => {
    const k = cacheKey(sl, tl, t);
    if (cache.has(k)) out[i] = cache.get(k);
    else todo.push(i);
  });
  if (!todo.length) return out;

  // Chunk by count and size
  const chunks = [];
  let cur = [], size = 0;
  for (const i of todo) {
    const len = texts[i].length;
    if (cur.length && (cur.length >= 60 || size + len > 4500)) { chunks.push(cur); cur = []; size = 0; }
    cur.push(i); size += len;
  }
  if (cur.length) chunks.push(cur);

  await pool(chunks, 4, async idxs => {
    const group = idxs.map(i => texts[i]);
    let res = null;
    if (batchEndpointWorks) {
      try { res = await translateMany(group, sl, tl); } catch (e) { res = null; }
      if (res === null && group.length > 1) batchEndpointWorks = false; // stop trying the batch endpoint
    }
    if (!res) {
      res = await pool(group, 6, async t => {
        try { return await translateOne(t, sl, tl); } catch (e) { return null; }
      });
    }
    idxs.forEach((i, j) => {
      const tr = res[j];
      out[i] = tr == null ? null : tr;
      if (tr != null) cachePut(cacheKey(sl, tl, texts[i]), tr);
    });
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Offscreen document (OCR + canvas rendering)                         */
/* ------------------------------------------------------------------ */

let creatingOffscreen = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL('offscreen.html');
  if (chrome.runtime.getContexts) {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
    if (ctx.length) return;
  }
  if (creatingOffscreen) return creatingOffscreen;
  creatingOffscreen = chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['WORKERS', 'DOM_PARSER'],
    justification: 'Run OCR (Tesseract web worker) and draw translated text onto images with canvas.'
  }).catch(e => { if (!/single offscreen/i.test(String(e))) throw e; })
    .finally(() => { creatingOffscreen = null; });
  return creatingOffscreen;
}

async function toOffscreen(msg) {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(bin);
}

async function fetchImageAsDataUrl(src) {
  if (src.startsWith('data:')) return src;
  const res = await fetch(src, { credentials: 'include' }).catch(() => fetch(src));
  if (!res.ok) throw new Error('Image HTTP ' + res.status);
  const blob = await res.blob();
  if (!/^image\//.test(blob.type) || /svg/.test(blob.type)) throw new Error('Unsupported image type ' + blob.type);
  if (blob.size > 12 * 1024 * 1024) throw new Error('Image too large');
  return `data:${blob.type};base64,` + arrayBufferToBase64(await blob.arrayBuffer());
}

function ocrLangFor(sl, pageLang) {
  const l = TL_findLang(sl !== 'auto' ? sl : pageLang);
  const code = l && l.tess ? l.tess : 'eng';
  return code === 'eng' ? 'eng' : code + '+eng';
}

// Safari: the native extension downloads the image (no CORS limits), shrinks it, and reads the
// text with Apple Vision. It returns the image it used plus the text lines in that image's pixels.
let safariQueue = Promise.resolve();
function safariOcr(msg) {
  const run = async () => {
    const lang = TL_findLang(msg.sl !== 'auto' ? msg.sl : msg.pageLang);
    const res = await sendNative({ type: 'ocr', url: msg.src, lang: lang ? lang.builtin : '' });
    if (!res.lines || !res.lines.length) return { jobId: null, paragraphs: [] };
    return LLImaging.jobFromLines(res.image, res.lines, { minConfidence: 40 });
  };
  const p = safariQueue.then(run);           // one image at a time keeps the extension's memory low
  safariQueue = p.catch(() => {});
  return p;
}

/* ------------------------------------------------------------------ */
/* Messaging                                                           */
/* ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;

  (async () => {
    switch (msg.type) {
      case 'getSettings':
        return getSettings();

      case 'openWelcome':
        await chrome.tabs.create({ url: 'welcome.html' });
        return { ok: true };

      case 'translate': {
        if (!(await getSettings()).consent) return { error: 'consent required' };
        const tr = await translateBatch(msg.texts, msg.sl || 'auto', msg.tl);
        return { translations: tr };
      }

      // Step 1 of the image pipeline: OCR. Returns paragraphs with text + boxes.
      case 'ocrImage': {
        if (IS_SAFARI) return safariOcr(msg);
        const dataUrl = await fetchImageAsDataUrl(msg.src);
        const lang = ocrLangFor(msg.sl, msg.pageLang);
        return toOffscreen({ type: 'ocr', dataUrl, lang });
      }

      // Step 2: paint translations over the image. Returns a new data URL.
      case 'renderImage':
        if (IS_SAFARI) return LLImaging.render(msg.jobId, msg.translations);
        return toOffscreen({ type: 'render', jobId: msg.jobId, translations: msg.translations });

      case 'releaseImage':
        if (IS_SAFARI) return { ok: LLImaging.release(msg.jobId) };
        return toOffscreen({ type: 'release', jobId: msg.jobId });

      default:
        return { error: 'unknown message ' + msg.type };
    }
  })().then(sendResponse, err => sendResponse({ error: String(err && err.message || err) }));
  return true;
});

/* ------------------------------------------------------------------ */
/* Context menu + keyboard shortcut                                    */
/* ------------------------------------------------------------------ */

chrome.runtime.onInstalled.addListener(async details => {
  if (details.reason === 'install') chrome.tabs.create({ url: 'welcome.html' });
  // Default target = browser UI language
  const stored = await STORE.get('targetLang');
  if (!stored.targetLang) {
    const ui = TL_findLang(chrome.i18n.getUILanguage());
    await STORE.set({ targetLang: ui ? ui.code : 'en' });
  }
  if (chrome.contextMenus) chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'tl-page', title: 'Translate this page', contexts: ['page', 'selection', 'link'] });
    chrome.contextMenus.create({ id: 'tl-image', title: 'Translate text in this image', contexts: ['image'] });
    chrome.contextMenus.create({ id: 'tl-restore', title: 'Show original', contexts: ['page', 'selection', 'link', 'image'] });
  });
});

async function sendToTab(tabId, msg, frameId) {
  const opts = frameId != null ? { frameId } : undefined;
  try {
    return await chrome.tabs.sendMessage(tabId, msg, opts);
  } catch (e) {
    // Content script not present yet (e.g. tab opened before install) — inject and retry.
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['languages.js', 'content.js'] });
    return chrome.tabs.sendMessage(tabId, msg, opts);
  }
}

if (chrome.contextMenus) chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || tab.id == null) return;
  const settings = await getSettings();
  if (info.menuItemId === 'tl-page') sendToTab(tab.id, { type: 'start', settings });
  if (info.menuItemId === 'tl-restore') sendToTab(tab.id, { type: 'stop' });
  if (info.menuItemId === 'tl-image') sendToTab(tab.id, { type: 'translateImageBySrc', src: info.srcUrl, settings }, info.frameId);
});

if (chrome.commands) chrome.commands.onCommand.addListener(async cmd => {
  if (cmd !== 'toggle-translation') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  const settings = await getSettings();
  sendToTab(tab.id, { type: 'toggle', settings });
});

// Push setting changes to all tabs so active translations update live (e.g. new target language).
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync' && area !== 'local') return;
  const settings = await getSettings();
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'settingsChanged', settings }).catch(() => {});
});
