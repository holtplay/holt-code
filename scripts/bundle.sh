#!/bin/sh
# Wrap build/holt-code into "Holt Code.app" (ad-hoc signed) and zip it.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/build/Holt Code.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp "$ROOT/build/${1:-holt-code}" "$APP/Contents/MacOS/holt-code"
strip -x "$APP/Contents/MacOS/holt-code" 2>/dev/null || true
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Holt Code</string>
  <key>CFBundleDisplayName</key><string>Holt Code</string>
  <key>CFBundleIdentifier</key><string>build.holt.code</string>
  <key>CFBundleExecutable</key><string>holt-code</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>CFBundleDocumentTypes</key><array><dict>
    <key>CFBundleTypeName</key><string>Folder or text file</string>
    <key>CFBundleTypeRole</key><string>Viewer</string>
    <key>LSHandlerRank</key><string>Alternate</string>
    <key>LSItemContentTypes</key><array><string>public.folder</string><string>public.data</string></array>
  </dict></array>
</dict></plist>
PLIST
codesign --force --sign - "$APP"
(cd "$ROOT/build" && rm -f HoltCode-mac-arm64.zip && ditto -c -k --keepParent "Holt Code.app" HoltCode-mac-arm64.zip)
ls -lh "$ROOT/build/HoltCode-mac-arm64.zip"
