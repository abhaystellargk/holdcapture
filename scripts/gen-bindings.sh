#!/bin/sh
# Regenerate the TypeScript bindings from the committed WASM WITHOUT losing web/bindings/package-lock.json
# (stellar contract bindings typescript --overwrite deletes it). Needs stellar CLI 30.0.1 and Node.
set -e
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
stellar contract bindings typescript --wasm wasm/hold_capture.wasm --output-dir "$tmp/bindings" --overwrite
mkdir -p web/bindings
rm -rf web/bindings/src
cp -r "$tmp/bindings/src" web/bindings/src
cp "$tmp/bindings/package.json" "$tmp/bindings/tsconfig.json" "$tmp/bindings/README.md" web/bindings/
[ -f "$tmp/bindings/.gitignore" ] && cp "$tmp/bindings/.gitignore" web/bindings/.gitignore
rm -rf "$tmp"
cd web/bindings
npm pkg set overrides.axios=1.22.0   # patched version; the SDK pins an older one
# keep the lockfile in step with package.json (no-op when nothing changed), then prove npm ci + build work
npm install --package-lock-only --no-audit --no-fund
npm ci --no-audit --no-fund
npm run build
echo "gen-bindings: ok (lockfile kept; npm ci + build passed)"
