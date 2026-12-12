# Changelog

## 1.0.1 — 2026-12-12
### Fixed
- **Typed text was being translated while you typed.** On sites that copy the input's value into its `value` attribute (React and similar frameworks), live mode translated the text in the field as you typed and overwrote it. Text you type into inputs, text areas and editable areas is now never changed.
- Text the page repeats from your typing elsewhere (live previews, greetings, chips) is left as you typed it.
- Dropdown option values (the data a form submits) are never changed; only the visible option labels are translated.

## 1.0.0 — 2026-12-07
- First release.
