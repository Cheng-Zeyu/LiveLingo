# Chrome Web Store submission – copy/paste text

## Store listing
**Name:** LiveLingo – Page & Image Translator
**Category:** Tools (or Productivity)
**Short description (≤132 chars):**
Translate whole pages live — text, dropdowns, buttons and the text inside images — into 80+ languages. Open source.

**Detailed description:**
LiveLingo translates the web page you're reading, in place, and keeps it translated as the page changes.

• Whole page: paragraphs, menus, dropdown options, buttons, placeholders, tooltips and the page title
• Text inside images: on-device OCR reads text in pictures and redraws it in your language
• Live mode: new content (infinite scroll, chats, opened menus, carousels) is translated automatically
• 80+ languages with auto-detection; change the language and the page updates instantly
• One click or Alt+T shows the original again
• Choose Google Translate (online) or Chrome's on-device translator (private, offline)
• Always-translate per site
• Free, open source (MIT), no account, no tracking
Source code: https://github.com/Cheng-Zeyu/LiveLingo

## Privacy practices tab
**Single purpose:** Translate the content of web pages the user is viewing, including text in images, into a language the user chooses.

**Permission justifications**
- `storage`: Save the user's language choices, toggles and the list of sites to translate automatically.
- `offscreen`: Run OCR (a WebAssembly web worker) and canvas drawing to read and redraw text inside images; service workers can't do this.
- `contextMenus`: Right-click items "Translate this page", "Translate text in this image" and "Show original".
- `activeTab`: Act on the current tab when the user clicks the toolbar button or presses the shortcut.
- `scripting`: Inject the translator into tabs that were already open before installation, when the user asks to translate them.
- Host permission `<all_urls>`: The user can translate any website, so the content script must run on any page; the background must download images from any site to read the text in them, and reach the translation service.

**Remote code:** No. All executable code (including the OCR WebAssembly) is bundled in the package. Only OCR language data files (non-executable) are downloaded from cdn.jsdelivr.net.

**Data usage:** tick **Website content** (page text is sent to the chosen translation service when the user translates). Certify: not sold, not used for unrelated purposes, not used for creditworthiness.

**Privacy policy URL:** https://github.com/Cheng-Zeyu/LiveLingo/blob/main/PRIVACY.md

## Graphics you still need
- Icon 128×128: `extension/icons/icon128.png` ✔
- At least one screenshot, 1280×800 or 640×400 (take one of a translated page)
- Small promo tile 440×280 (optional but recommended)
