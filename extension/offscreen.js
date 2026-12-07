/* LiveLingo – offscreen document: OCR with Tesseract.js and repainting images with canvas. */

let worker = null;
let workerLang = null;
let queue = Promise.resolve();
const jobs = new Map();          // jobId -> { img, paragraphs (with boxes), mime }
let nextJob = 1;

async function getWorker(lang) {
  if (worker && workerLang === lang) return worker;
  if (worker) { try { await worker.terminate(); } catch (e) {} worker = null; }
  worker = await Tesseract.createWorker(lang, 1, {
    workerPath: chrome.runtime.getURL('lib/worker.min.js'),
    corePath: chrome.runtime.getURL('lib/core'),
    workerBlobURL: false
    // language data (.traineddata) is downloaded once from the jsDelivr CDN and cached in IndexedDB
  });
  workerLang = lang;
  return worker;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = src;
  });
}

const hasLetters = s => /\p{L}{2,}/u.test(s);
const isCJK = s => /[぀-ヿ㐀-鿿가-힯]/.test(s);

function joinLines(lines) {
  let out = '';
  for (const l of lines) {
    const t = l.text.replace(/\s+/g, ' ').trim();
    if (!out) { out = t; continue; }
    if (out.endsWith('-')) out = out.slice(0, -1) + t;
    else out += (isCJK(out.slice(-1)) ? '' : ' ') + t;
  }
  return out;
}

async function ocr(dataUrl, lang) {
  const img = await loadImage(dataUrl);
  const w = await getWorker(lang);
  const { data } = await w.recognize(img, {}, { blocks: true, text: true });

  // Canvas copy of the original, used to sample colours per line
  const W = img.naturalWidth, H = img.naturalHeight;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0);

  const paragraphs = [];
  const pushGroup = g => {
    const text = joinLines(g);
    if (text.length < 2) return;
    const bbox = {
      x0: Math.min(...g.map(l => l.bbox.x0)), y0: Math.min(...g.map(l => l.bbox.y0)),
      x1: Math.max(...g.map(l => l.bbox.x1)), y1: Math.max(...g.map(l => l.bbox.y1))
    };
    paragraphs.push({ text, lines: g.map(l => ({ bbox: l.bbox })), bbox, colors: g[0].colors });
  };

  for (const block of data.blocks || []) {
    for (const p of block.paragraphs || []) {
      const lines = (p.lines || []).filter(l => l.confidence >= 50 && hasLetters(l.text || ''));
      // Split a Tesseract paragraph wherever the style changes (size, colour, big gap):
      // a headline on a banner and the body text below it must be repainted separately.
      let group = [];
      for (const l of lines) {
        l.colors = sampleColors(cx, W, H, l.bbox);
        const prev = group[group.length - 1];
        if (prev) {
          const h1 = prev.bbox.y1 - prev.bbox.y0, h2 = l.bbox.y1 - l.bbox.y0;
          const ratio = h2 / Math.max(1, h1);
          const gap = l.bbox.y0 - prev.bbox.y1;
          const sameStyle = ratio > 0.75 && ratio < 1.33 && dist(prev.colors.bg, l.colors.bg) < 60 &&
                            dist(prev.colors.fg, l.colors.fg) < 120 && gap < Math.max(h1, h2) * 0.9;
          if (!sameStyle) { pushGroup(group); group = []; }
        }
        group.push(l);
      }
      if (group.length) pushGroup(group);
    }
  }
  if (!paragraphs.length) return { jobId: null, paragraphs: [] };

  const jobId = nextJob++;
  const mime = /^data:image\/jpe?g/.test(dataUrl) ? 'image/jpeg' : 'image/png';
  jobs.set(jobId, { img, paragraphs, mime });
  // Forget jobs that never get rendered
  setTimeout(() => jobs.delete(jobId), 5 * 60 * 1000);
  return { jobId, paragraphs: paragraphs.map(p => p.text) };
}

/* ---------- colour helpers ---------- */

function pixel(d, w, x, y) { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; }
function dist(a, b) { return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]); }
function median(arr) { const s = arr.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; }
function lum(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }

function sampleColors(ctx, W, H, box) {
  const pad = 3;
  const x0 = Math.max(0, box.x0 - pad), y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(W - 1, box.x1 + pad), y1 = Math.min(H - 1, box.y1 + pad);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w < 2 || h < 2) return { bg: [255, 255, 255], fg: [0, 0, 0] };
  const d = ctx.getImageData(x0, y0, w, h).data;

  // Background = median of the border ring
  const ring = [];
  for (let x = 0; x < w; x++) { ring.push(pixel(d, w, x, 0), pixel(d, w, x, h - 1)); }
  for (let y = 0; y < h; y++) { ring.push(pixel(d, w, 0, y), pixel(d, w, w - 1, y)); }
  const bg = [0, 1, 2].map(c => median(ring.map(p => p[c])));

  // Foreground = average of the pixels most different from the background
  const inner = [];
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 4000)));
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const p = pixel(d, w, x, y);
    inner.push([dist(p, bg), p]);
  }
  inner.sort((a, b) => b[0] - a[0]);
  const top = inner.slice(0, Math.max(1, Math.floor(inner.length * 0.08)));
  let fg = [0, 1, 2].map(c => top.reduce((s, t) => s + t[1][c], 0) / top.length);
  if (dist(fg, bg) < 90) fg = lum(bg) > 140 ? [0, 0, 0] : [255, 255, 255];
  return { bg, fg };
}

/* ---------- text layout ---------- */

function wrap(ctx, text, maxW) {
  const tokens = isCJK(text) ? Array.from(text) : text.split(/(\s+)/);
  const lines = [];
  let line = '';
  for (const tok of tokens) {
    const test = line + tok;
    if (ctx.measureText(test).width > maxW && line.trim()) {
      lines.push(line.trimEnd());
      line = tok.trimStart();
    } else line = test;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

function fitText(ctx, text, box, startSize) {
  const maxW = Math.max(10, box.x1 - box.x0);
  const maxH = Math.max(8, box.y1 - box.y0);
  for (let size = Math.round(startSize); size >= 7; size--) {
    ctx.font = `${size}px "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif`;
    const lines = wrap(ctx, text, maxW);
    const lh = size * 1.15;
    const widest = Math.max(...lines.map(l => ctx.measureText(l).width));
    if (lines.length * lh <= maxH * 1.08 && widest <= maxW * 1.02) return { size, lines, lh };
  }
  ctx.font = `7px sans-serif`;
  return { size: 7, lines: wrap(ctx, text, maxW), lh: 8 };
}

function render(jobId, translations) {
  const job = jobs.get(jobId);
  if (!job) throw new Error('Image job expired');
  const { img, paragraphs, mime } = job;
  const W = img.naturalWidth, H = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);


  paragraphs.forEach((p, i) => {
    const tr = translations[i];
    if (!tr || tr.trim() === p.text.trim()) return;
    const { bg, fg } = p.colors;
    const pad = 2;
    const box = { x0: p.bbox.x0 - pad, y0: p.bbox.y0 - pad, x1: p.bbox.x1 + pad, y1: p.bbox.y1 + pad };

    ctx.fillStyle = `rgb(${bg.map(Math.round).join(',')})`;
    ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);

    const lineHeights = p.lines.map(l => l.bbox.y1 - l.bbox.y0);
    const start = median(lineHeights) * 0.9;
    const { lines, lh } = fitText(ctx, tr, box, start);
    ctx.fillStyle = `rgb(${fg.map(Math.round).join(',')})`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = p.lines.length === 1 && Math.abs((box.x0 + box.x1) / 2 - W / 2) < W * 0.05 ? 'center' : 'left';
    const totalH = lines.length * lh;
    let y = box.y0 + (box.y1 - box.y0 - totalH) / 2 + lh / 2;
    const x = ctx.textAlign === 'center' ? (box.x0 + box.x1) / 2 : box.x0 + pad;
    for (const line of lines) { ctx.fillText(line, x, y); y += lh; }
  });

  jobs.delete(jobId);
  return { dataUrl: canvas.toDataURL(mime, 0.92) };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  const run = async () => {
    if (msg.type === 'ocr') return ocr(msg.dataUrl, msg.lang);
    if (msg.type === 'render') return render(msg.jobId, msg.translations);
    if (msg.type === 'release') { jobs.delete(msg.jobId); return { ok: true }; }
    return { error: 'unknown offscreen message' };
  };
  // Serialize OCR jobs: one Tesseract worker, one image at a time
  const p = queue.then(run);
  queue = p.catch(() => {});
  p.then(sendResponse, e => sendResponse({ error: String(e && e.message || e) }));
  return true;
});
