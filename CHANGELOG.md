# Changelog

## 1.1.0 — 2026-12-12
### Added
- **iPhone and iPad:** LiveLingo as a Safari extension, in `ios/`. It shares the Chrome code. Text in pictures is read on the device with Apple's Vision framework. Build it with `ios/build-ios.sh`; see `ios/README.md`.
- Phone-friendly floating bar and popup: larger touch targets, and no zooming when you pick a language.

### Fixed
- **On-device mode no longer falls back to Google.** If you chose on-device translation and it isn't available, LiveLingo now shows a notice instead of quietly sending the page text to Google Translate.

### Changed
- The image layout and repainting code moved to `extension/imaging.js`, shared by Chrome and Safari.

## 1.0.1 — 2026-12-12
### Fixed
- **Typed text was being translated while you typed.** On sites that copy the input's value into its `value` attribute (React and similar frameworks), live mode translated the text in the field as you typed and overwrote it. Text you type into inputs, text areas and editable areas is now never changed.
- Text the page repeats from your typing elsewhere (live previews, greetings, chips) is left as you typed it.
- Dropdown option values (the data a form submits) are never changed; only the visible option labels are translated.

## 1.0.0 — 2026-12-07
- First release.
