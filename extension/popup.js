const DEFAULTS = {
  sourceLang: 'auto', targetLang: 'en', engine: 'google',
  translateImages: true, live: true, translateAttributes: true,
  autoSites: [], alwaysTranslate: false, consent: false
};
const $ = id => document.getElementById(id);
let tab = null, host = '', settings = null, active = false;

function fillLangs() {
  for (const l of TL_LANGS) {
    $('sourceLang').add(new Option(l.name, l.code));
    $('targetLang').add(new Option(l.name, l.code));
  }
}

function msg(text, err = false) { $('msg').textContent = text || ''; $('msg').className = err ? 'err' : ''; }

function render(status) {
  active = !!(status && status.active);
  const busy = status && status.pending > 0;
  $('state').textContent = active ? (busy ? 'Translating\u2026' : 'On') : 'Off';
  $('state').className = 'badge' + (active ? (busy ? ' busy' : ' on') : '');
  $('go').textContent = active ? 'Show original' : 'Translate page';
  $('go').classList.toggle('restore', active);
}

async function sendTab(message, topOnly = false) {
  if (!tab) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, message, topOnly ? { frameId: 0 } : undefined);
  } catch (e) {
    // Content script missing (tab opened before install / restricted page)
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['languages.js', 'content.js'] });
      return await chrome.tabs.sendMessage(tab.id, message, topOnly ? { frameId: 0 } : undefined);
    } catch (e2) {
      msg("This page can't be translated (browser-internal page).", true);
      return null;
    }
  }
}

async function save(patch) {
  Object.assign(settings, patch);
  await (chrome.storage.sync || chrome.storage.local).set(patch); // background pushes the change to the page -> live re-translate
}

async function init() {
  fillLangs();
  if (!chrome.offscreen) {                       // Safari: no Chrome built-in translator, no keyboard shortcut
    const opt = document.querySelector('#engine option[value="builtin"]');
    if (opt) opt.remove();
    document.querySelector('.kbd').style.display = 'none';
  }
  settings = { ...DEFAULTS, ...(await (chrome.storage.sync || chrome.storage.local).get(DEFAULTS)) };
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { host = new URL(tab.url).hostname; } catch (e) { host = ''; }
  $('host').textContent = host || 'this site';

  $('sourceLang').value = settings.sourceLang;
  $('targetLang').value = settings.targetLang;
  $('engine').value = settings.engine;
  for (const k of ['translateImages', 'live', 'translateAttributes', 'alwaysTranslate']) $(k).checked = !!settings[k];
  $('autoSite').checked = settings.autoSites.includes(host);
  $('autoSite').disabled = !host;

  render(await sendTab({ type: 'status' }, true));

  $('sourceLang').onchange = e => save({ sourceLang: e.target.value });
  $('targetLang').onchange = async e => {
    await save({ targetLang: e.target.value });
    if (!active) { render(await sendTab({ type: 'start', settings })); }
  };
  $('engine').onchange = e => save({ engine: e.target.value });
  for (const k of ['translateImages', 'live', 'translateAttributes', 'alwaysTranslate']) {
    $(k).onchange = e => save({ [k]: e.target.checked });
  }
  $('autoSite').onchange = async e => {
    const set = new Set(settings.autoSites);
    e.target.checked ? set.add(host) : set.delete(host);
    await save({ autoSites: [...set] });
    if (e.target.checked && !active) render(await sendTab({ type: 'start', settings }));
  };
  $('swap').onclick = async () => {
    const from = $('sourceLang').value, to = $('targetLang').value;
    if (from === 'auto') { msg('Pick a source language to swap.'); return; }
    $('sourceLang').value = to; $('targetLang').value = from;
    await save({ sourceLang: to, targetLang: from });
  };
  $('go').onclick = async () => {
    msg('');
    if (!settings.consent) { chrome.tabs.create({ url: 'welcome.html' }); window.close(); return; }
    render(await sendTab({ type: active ? 'stop' : 'start', settings }));
  };

  // Keep the badge fresh while the popup is open
  setInterval(async () => render(await sendTab({ type: 'status' }, true)), 800);
}

init();
