# LiveLingo privacy policy

_Last updated: December 2026_

LiveLingo is an open-source browser extension that translates web pages. It has no server of its own, no account, no analytics and no ads.

## What leaves your browser, and only when you translate
- **Text to be translated.** When you translate a page, the visible text (and text found in images) is sent to the translation engine you selected:
  - **Google Translate (default):** text is sent to `translate.googleapis.com`. Google's privacy policy applies: https://policies.google.com/privacy
  - **Chrome built-in:** translation happens on your device; no text is sent anywhere.
- **Images.** To read text in images, the extension downloads the image from the site it came from and runs OCR **locally** in your browser. Images themselves are never uploaded anywhere.
- **OCR language models** are downloaded once from `cdn.jsdelivr.net`. No personal data is included in those requests.

## What is stored
- Your settings (languages, toggles, list of sites to auto-translate) are stored with `chrome.storage.sync`, which Chrome may sync across your signed-in browsers.
- Translations are cached in memory only and are discarded when the browser stops the extension.

## What is not collected
LiveLingo does not collect, sell or share browsing history, personal information or usage data. The developer receives nothing.

## Avoid translating sensitive pages
With the Google engine, any page you choose to translate is sent to Google. Do not translate pages containing passwords, banking or health information, or switch to the on-device engine.

## Contact
Open an issue on the GitHub repository.
