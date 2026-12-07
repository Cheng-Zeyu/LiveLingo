#!/usr/bin/env bash
# Builds dist/livelingo-<version>.zip — the file you upload to the Chrome Web Store.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(python3 -c "import json;print(json.load(open('extension/manifest.json'))['version'])")
mkdir -p dist
rm -f "dist/livelingo-$VERSION.zip"
(cd extension && zip -qr "../dist/livelingo-$VERSION.zip" . -x '*.DS_Store')
echo "Built dist/livelingo-$VERSION.zip"
