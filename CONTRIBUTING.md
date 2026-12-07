# Contributing

Issues and pull requests are welcome.

1. Fork, then load `extension/` via `chrome://extensions` → Developer mode → **Load unpacked**.
2. After editing, click the reload icon on the extension card and refresh the test page.
3. Keep it dependency-free at runtime: no remote code (Chrome Web Store rule) — everything executable must live in `extension/`.
4. Bump `version` in `extension/manifest.json` for user-visible changes.

Code layout is described in the README.
