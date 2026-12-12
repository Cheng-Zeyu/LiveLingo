/* LiveLingo – shared image code (needs a page with DOM + canvas).
 * Used by offscreen.js in Chrome and by the background page in Safari.
 * Takes recognised text lines, groups them into regions, samples their colours,
 * and repaints each region with its translation.
 */
(function () {
  const jobs = new Map();          // jobId -> { img, paragraphs, mime }
  let nextJob = 1;

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode image'));
      img.src = src;
    });
  }

  const hasLetters = s => /\p{L}{2,}/u.test(s);
  const isCJK = s => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s);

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

  /* ---------- colour helpers ---------- */

  function pixel(d, w, x, y) { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; }
  function dist(a, b) { return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]); }
  function median(arr) { const s = arr.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; }
  function lum(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }

  function sampleColors(ctx, W, H, box) {
    const pad = 3;
    const x0 = Math.max(0, Math.floor(box.x0 - pad)), y0 = Math.max(0, Math.floor(box.y0 - pad));
    const x1 = Math.min(W - 1, Math.ceil(box.x1 + pad)), y1 = Math.min(H - 1, Math.ceil(box.y1 + pad));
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

  /* ---------- grouping ---------- */

  // Canvas copy of an image, for colour sampling
  function canvasOf(img) {
    const W = img.naturalWidth, H = img.naturalHeight;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    return { cx, W, H };
  }

  // Lines of one block, in reading order -> regions that share one style.
  // Splits wherever size, colour or spacing changes: a headline on a banner and
  // the body text below it must be repainted separately.
  function splitByStyle(lines, cx, W, H, out) {
    const pushGroup = g => {
      if (!g.length) return;
      const text = joinLines(g);
      if (text.length < 2) return;
      const bbox = {
        x0: Math.min(...g.map(l => l.bbox.x0)), y0: Math.min(...g.map(l => l.bbox.y0)),
        x1: Math.max(...g.map(l => l.bbox.x1)), y1: Math.max(...g.map(l => l.bbox.y1))
      };
      out.push({ text, lines: g.map(l => ({ bbox: l.bbox })), bbox, colors: g[0].colors });
    };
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
    pushGroup(group);
  }

  // For OCR engines that only return loose lines (Apple Vision): cluster lines that sit
  // under each other into blocks, then split each block by style.
  function clusterLines(lines) {
    const sorted = lines.slice().sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
    const blocks = [];
    for (const l of sorted) {
      const h = l.bbox.y1 - l.bbox.y0;
      let home = null;
      for (const b of blocks) {
        const last = b[b.length - 1];
        const lh = last.bbox.y1 - last.bbox.y0;
        const gap = l.bbox.y0 - last.bbox.y1;
        const overlap = Math.min(l.bbox.x1, last.bbox.x1) - Math.max(l.bbox.x0, last.bbox.x0);
        const narrower = Math.min(l.bbox.x1 - l.bbox.x0, last.bbox.x1 - last.bbox.x0);
        if (gap > -0.3 * h && gap < Math.max(h, lh) && overlap > 0.3 * narrower) { home = b; break; }
      }
      if (home) home.push(l); else blocks.push([l]);
    }
    return blocks;
  }

  /* ---------- jobs ---------- */

  function createJob(img, paragraphs, mime) {
    if (!paragraphs.length) return { jobId: null, paragraphs: [] };
    const jobId = nextJob++;
    jobs.set(jobId, { img, paragraphs, mime });
    setTimeout(() => jobs.delete(jobId), 5 * 60 * 1000);   // forget jobs that never get rendered
    return { jobId, paragraphs: paragraphs.map(p => p.text) };
  }

  // lines: [{ text, bbox:{x0,y0,x1,y1}, confidence(0-100) }] in image pixels, any order
  async function jobFromLines(dataUrl, lines, opts = {}) {
    const img = await loadImage(dataUrl);
    const { cx, W, H } = canvasOf(img);
    const minConf = opts.minConfidence ?? 50;
    const usable = lines.filter(l => (l.confidence ?? 100) >= minConf && hasLetters(l.text || ''));
    const blocks = opts.blocks || clusterLines(usable);
    const paragraphs = [];
    for (const b of blocks) splitByStyle(b.filter(l => usable.includes(l)), cx, W, H, paragraphs);
    const mime = /^data:image\/jpe?g/.test(dataUrl) ? 'image/jpeg' : 'image/png';
    return createJob(img, paragraphs, mime);
  }

  /* ---------- text layout + render ---------- */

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
      ctx.font = `${size}px -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif`;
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

  self.LLImaging = { loadImage, canvasOf, splitByStyle, clusterLines, jobFromLines, createJob, render,
                     release: id => jobs.delete(id), hasLetters };
})();
