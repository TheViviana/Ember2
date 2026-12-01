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

# 标准拖拽安装布局：DMG 内同时放 Ember.app 与 /Applications 快捷方式。
# 缺少这个快捷方式时，用户往往直接双击 DMG 里的 app 运行，导致：
# 1) 启动台看不到 Ember；2) 每次重新挂载都被 Gatekeeper 再次校验。
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/ember-dmg.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/Ember.app"
ln -s /Applications "$STAGE/Applications"

hdiutil create -volname "Ember" -srcfolder "$STAGE" -ov -format UDZO "$DMG"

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