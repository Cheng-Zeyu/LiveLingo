#!/usr/bin/env bash
# Builds the LiveLingo iPhone/iPad app (Safari extension) Xcode project from the shared extension code.
# Run on a Mac with Xcode installed:   ./ios/build-ios.sh
# Optional: BUNDLE_ID=com.yourname.livelingo ./ios/build-ios.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUNDLE_ID="${BUNDLE_ID:-com.chengzeyu.LiveLingo}"
APP_NAME="LiveLingo"
OUT="$ROOT/ios/build"
EXT="$OUT/safari-extension"

echo "› Preparing the Safari version of the extension"
rm -rf "$EXT"
mkdir -p "$EXT"
# Same code as Chrome, minus the Chrome-only OCR (Tesseract + offscreen page): Safari uses Apple Vision.
(cd "$ROOT/extension" && tar --exclude=lib --exclude=offscreen.html --exclude=offscreen.js -cf - .) | (cd "$EXT" && tar -xf -)

/usr/bin/python3 - "$EXT/manifest.json" <<'PY'
import json, sys
path = sys.argv[1]
m = json.load(open(path))
# Safari on iOS needs a non-persistent background *page* (not a service worker).
m["background"] = {"scripts": ["languages.js", "imaging.js", "background.js"], "persistent": False}
perms = [p for p in m.get("permissions", []) if p not in ("offscreen", "contextMenus")]
perms.append("nativeMessaging")          # talk to SafariWebExtensionHandler.swift (Vision OCR)
m["permissions"] = perms
m.pop("commands", None)                  # no keyboard shortcuts on iPhone
m.pop("content_security_policy", None)   # no WebAssembly needed without Tesseract
json.dump(m, open(path, "w"), indent=2, ensure_ascii=False)
PY

echo "› Generating the Xcode project"
# The converter ships inside Xcode.app, not the Command Line Tools. If xcode-select points at the
# Command Line Tools, use an installed Xcode for this script only.
find_tool() {
  for t in safari-web-extension-packager safari-web-extension-converter; do
    if xcrun --find "$t" >/dev/null 2>&1; then echo "$t"; return 0; fi
  done
  return 1
}
if ! TOOL="$(find_tool)"; then
  for app in /Applications/Xcode.app /Applications/Xcode*.app "$HOME"/Applications/Xcode*.app; do
    if [ -d "$app/Contents/Developer" ]; then
      export DEVELOPER_DIR="$app/Contents/Developer"
      if TOOL="$(find_tool)"; then echo "  (using $app)"; break; fi
    fi
  done
fi
if [ -z "${TOOL:-}" ]; then
  echo "Could not find Apple's Safari extension converter." >&2
  echo "It comes with the full Xcode app (not just the Command Line Tools):" >&2
  echo "  1. Install Xcode from the Mac App Store, open it once and accept the license." >&2
  echo "  2. Run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer" >&2
  echo "  3. Run this script again." >&2
  exit 1
fi
xcrun "$TOOL" "$EXT" \
  --project-location "$OUT" \
  --app-name "$APP_NAME" \
  --bundle-identifier "$BUNDLE_ID" \
  --swift --ios-only --copy-resources \
  --no-open --no-prompt --force

PROJ_DIR="$OUT/$APP_NAME"
echo "› Installing LiveLingo's native code"
HANDLER="$(find "$PROJ_DIR" -name SafariWebExtensionHandler.swift -not -path '*/build/*' | head -1)"
if [ -z "$HANDLER" ]; then echo "Could not find SafariWebExtensionHandler.swift in $PROJ_DIR" >&2; exit 1; fi
cp "$ROOT/ios/native/SafariWebExtensionHandler.swift" "$HANDLER"

FOUND_MAIN=0
while IFS= read -r -d '' main; do
  cp "$ROOT/ios/native/Main.html" "$main"; FOUND_MAIN=1
done < <(find "$PROJ_DIR" -name Main.html -not -path '*/build/*' -print0)
[ "$FOUND_MAIN" = 1 ] || echo "Note: the app's Main.html was not found; the app will show Apple's default text."

XCODEPROJ="$(find "$PROJ_DIR" -maxdepth 1 -name '*.xcodeproj' | head -1)"
echo
echo "✓ Done: $XCODEPROJ"
echo "  Next: open it, pick your Team under Signing & Capabilities for BOTH targets, connect your iPhone, press Run."
echo "  App icon: drag ios/AppIcon-1024.png into Assets › AppIcon."
