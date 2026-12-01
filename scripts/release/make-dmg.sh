#!/usr/bin/env bash
# 从已签名的 .app 生成 DMG；有签名身份时同时签 DMG，否则只生成未签名 DMG。
#
# 用法：./scripts/release/make-dmg.sh [path/to/Ember.app]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

TARGET="${EMBER_BUILD_TARGET:-universal-apple-darwin}"
BUNDLE_DIR="${CARGO_TARGET_DIR:-src-tauri/target}/$TARGET/release/bundle"
APP="${1:-$BUNDLE_DIR/macos/Ember.app}"
DMG_DIR="$BUNDLE_DIR/dmg"
DMG="$DMG_DIR/Ember.dmg"

if [[ ! -d "$APP" ]]; then
  echo "错误：未找到 $APP，先运行 build-macos.sh" >&2
  exit 66
fi
mkdir -p "$DMG_DIR"

hdiutil create -volname "Ember" -srcfolder "$APP" -ov -format UDZO "$DMG"

IDENTITY="${APPLE_SIGNING_IDENTITY:-}"
if [[ -z "$IDENTITY" ]]; then
  IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | awk -F'"' '/"/{print $2; exit}')"
fi
if [[ -n "$IDENTITY" ]]; then
  echo "签名 DMG：$IDENTITY"
  codesign --force --options runtime --timestamp --sign "$IDENTITY" "$DMG"
else
  echo "警告：未找到签名身份，跳过 DMG 签名（本地验证用）" >&2
fi

echo "DMG 已生成：$DMG"