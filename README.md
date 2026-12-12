# LiveLingo – live page & image translator for Chrome

![LiveLingo](store/promo/LiveLingo-marquee-promo-1400x560.png)

Translates a whole web page in place: normal text, dropdown menus, buttons, placeholders, tooltips, the page title, and the **text inside images** (OCR). Live mode keeps translating as the page changes. Pick your languages from dropdowns; one click (or **Alt+T**) brings back the original.

Free and open source under the [MIT license](LICENSE).

| Original | Translated |
|---|---|
| ![Original](store/screenshots/LiveLingo-screenshot-8-dropdown-original-1280x800.png) | ![Translated](store/screenshots/LiveLingo-screenshot-7-dropdown-translated-1280x800.png) |

## Install

**iPhone / iPad (Safari):** see [ios/README.md](ios/README.md). You build it with Xcode on a Mac; text in pictures is read on the device with Apple's Vision framework.

**Chrome:**

**From source (developer mode)**
1. Download this repo (green **Code** button → *Download ZIP*) and unzip it, or `git clone` it.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.

**From a release:** download `livelingo-x.y.z.zip` from [Releases](../../releases), unzip it, then load it the same way.

## Use
- **Popup:** choose *From* (or *Detect language*) and *To*, then click **Translate page**. If you change *To* while a page is translated, the page switches to the new language straight away.
- **Floating pill** (bottom right of the page): change the language, or switch between **Original** and **Translate**.
- **Alt+T** turns translation on or off for the current tab.
- **Right-click:** *Translate this page*, *Translate text in this image*, *Show original*.
- **Always translate this site / every site:** pages translate automatically on load. A page whose declared language already matches your target is skipped.

## How it works
| Part | File | What it does |
|---|---|---|
| Content script | `content.js` | Walks text nodes and attributes. Translates whatever is on or near the screen first (IntersectionObserver), batches requests, and watches for changes with MutationObserver. Skips `code`, `textarea`, editable areas and anything marked `translate="no"` or `.notranslate`. Keeps every original so **Original** restores the page exactly. |
| Background | `background.js` | Stores settings, translates in batches with a cache and retries, fetches images and controls the image pipeline. |
| Offscreen page | `offscreen.js` | Runs Tesseract.js OCR. Splits the recognised text into regions by style. Paints over each region using its own background colour, then draws the translated text in the original text colour, sized to fit. The page then shows that repainted image in place of the original. |

**Translation engines**
- *Google Translate (online)*: the free web endpoint, which needs no API key.
- *Chrome built-in (on-device)*: Chrome's Translator API (Chrome 138+). It's private and works offline once the language model has downloaded. If that API isn't available, the extension falls back to Google.

**Image OCR:** the first time you translate an image in a given source language, the extension downloads that language's model (about 2–10 MB) from the jsDelivr CDN and caches it. Source language *Detect* uses the page's declared language for OCR, and English as a fallback. Images smaller than about 80×24 px, SVGs and blob images are skipped.

## Known limits
- Text drawn on `<canvas>`, inside cross-origin iframes the extension can't reach, and CSS background images is not translated.
- OCR quality depends on the image: stylised fonts or text over busy photos can be missed.
- The free Google endpoint is unofficial and can rate-limit heavy use. For production, switch `translateOne`/`translateMany` in `background.js` to the official Cloud Translation API or DeepL with your own key.

## Development
```
extension/        the extension itself (load this folder in Chrome)
  manifest.json   Manifest V3
  content.js      page translation, live updates, image swapping
  background.js   settings, translation requests, image pipeline
  offscreen.*     OCR (Tesseract.js) + canvas repainting
  popup.*         toolbar popup
scripts/package.sh  builds dist/livelingo-<version>.zip for the Chrome Web Store
store/             promo tiles and screenshots for the Chrome Web Store listing
ios/               iPhone/iPad Safari extension: native Swift code, app screen, build script
  imaging.js      (in extension/) image layout + repainting, shared by Chrome and Safari
```
Release: bump `version` in `extension/manifest.json`, then `git tag v1.0.1 && git push --tags`. The GitHub Action builds the zip and attaches it to a release.

## Privacy
See [PRIVACY.md](PRIVACY.md). The extension has no server and collects nothing. Text you translate goes to the engine you choose; OCR runs locally.

## Credits
OCR is done by [tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
