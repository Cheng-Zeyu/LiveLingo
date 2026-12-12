/* LiveLingo – Chrome offscreen document: OCR with Tesseract.js; layout and repainting live in imaging.js. */

let worker = null;
let workerLang = null;
let queue = Promise.resolve();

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

async function ocr(dataUrl, lang) {
  const img = await LLImaging.loadImage(dataUrl);
  const w = await getWorker(lang);
  const { data } = await w.recognize(img, {}, { blocks: true, text: true });

  // Tesseract already groups lines into paragraphs: keep those as blocks
  const lines = [], blocks = [];
  for (const block of data.blocks || []) {
    for (const p of block.paragraphs || []) {
      const b = (p.lines || []).map(l => ({ text: l.text || '', bbox: l.bbox, confidence: l.confidence }));
      lines.push(...b);
      blocks.push(b);
    }
  }
  return LLImaging.jobFromLines(dataUrl, lines, { blocks, minConfidence: 50 });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  const run = async () => {
    if (msg.type === 'ocr') return ocr(msg.dataUrl, msg.lang);
    if (msg.type === 'render') return LLImaging.render(msg.jobId, msg.translations);
    if (msg.type === 'release') { LLImaging.release(msg.jobId); return { ok: true }; }
    return { error: 'unknown offscreen message' };
  };
  // Serialize OCR jobs: one Tesseract worker, one image at a time
  const p = queue.then(run);
  queue = p.catch(() => {});
  p.then(sendResponse, e => sendResponse({ error: String(e && e.message || e) }));
  return true;
});
