#!/usr/bin/env bash
# Build the macOS Apple Silicon (arm64) .app bundle, DMG disk image, and ZIP archive.
set -euo pipefail

if [[ -n "${PHONALYZE_DEMO_DIR:-}" ]]; then
  echo "Unset PHONALYZE_DEMO_DIR before building public packages. Local demo audio must stay out of the public release." >&2
  exit 1
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "packaging/macos/release.sh must be run on macOS." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
TOOLS="$ROOT/.tools"
DIST="$ROOT/dist"
TARGET="aarch64-apple-darwin"
CARGO_TARGET="${CARGO_TARGET_DIR:-$ROOT/target}"

ORT_VERSION="1.23.2"
ORT_NAME="onnxruntime-osx-arm64-${ORT_VERSION}"
ORT_ARCHIVE="$TOOLS/${ORT_NAME}.tgz"
ORT_URL="https://github.com/microsoft/onnxruntime/releases/download/v${ORT_VERSION}/${ORT_NAME}.tgz"
ORT_SHA256="b4d513ab2b26f088c66891dbbc1408166708773d7cc4163de7bdca0e9bbb7856"

VERSION="$(sed -nE 's/^version = "([0-9]+\.[0-9]+\.[0-9]+)"/\1/p' "$ROOT/Cargo.toml" | head -n 1)"
if [[ -z "$VERSION" ]]; then
  echo "Expected a numeric major.minor.patch package version in Cargo.toml." >&2
  exit 1
fi

verify_sha256() {
  local file="$1"
  local expected="$2"
  local actual
  actual="$(shasum -a 256 "$file" | awk '{print tolower($1)}')"
  if [[ "$actual" != "$expected" ]]; then
    echo "Incorrect SHA-256 for $file (got $actual, expected $expected)." >&2
    return 1
  fi
}

fetch_ort() {
  mkdir -p "$TOOLS"
  if [[ -f "$ORT_ARCHIVE" ]]; then
    verify_sha256 "$ORT_ARCHIVE" "$ORT_SHA256"
    return 0
  fi
  local partial="${ORT_ARCHIVE}.$$.part"
  trap 'rm -f "$partial"' RETURN
  echo "Downloading ONNX Runtime ${ORT_VERSION} (osx-arm64)..."
  curl --fail --silent --show-error --location --proto '=https' \
    --connect-timeout 20 --max-time 900 -o "$partial" "$ORT_URL"
  verify_sha256 "$partial" "$ORT_SHA256"
  mv -f "$partial" "$ORT_ARCHIVE"
  trap - RETURN
}

cd "$ROOT"

node build.cjs
if [[ ! -f "$ROOT/assets/Phonalyze.icns" ]]; then
  node packaging/icon.cjs
fi

cargo build --release --locked --target "$TARGET" --bin Phonalyze
fetch_ort

APP="$DIST/Phonalyze.app"
CONTENTS="$APP/Contents"
DMG="$DIST/Phonalyze-macOS-arm64.dmg"
ZIP="$DIST/Phonalyze-macOS-arm64.zip"
DMG_STAGE="$DIST/.dmg-stage.$$"
ORT_EXTRACT="$DIST/.ort-stage.$$"

cleanup() {
  rm -rf "$DMG_STAGE" "$ORT_EXTRACT"
}
trap cleanup EXIT

rm -rf "$APP" "$DMG" "$ZIP" "$DMG_STAGE" "$ORT_EXTRACT"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Frameworks" "$CONTENTS/Resources"

# Generate target-specific third-party Rust notices directly into Resources.
node packaging/notices.cjs --target "$TARGET" --out "$CONTENTS/Resources/THIRD-PARTY.txt"

cp "$CARGO_TARGET/$TARGET/release/Phonalyze" "$CONTENTS/MacOS/Phonalyze"
chmod 755 "$CONTENTS/MacOS/Phonalyze"

# Whitelist-extract only the three required entries from the verified archive.
mkdir -p "$ORT_EXTRACT"
tar -xzf "$ORT_ARCHIVE" -C "$ORT_EXTRACT" \
  "${ORT_NAME}/lib/libonnxruntime.${ORT_VERSION}.dylib" \
  "${ORT_NAME}/LICENSE" \
  "${ORT_NAME}/ThirdPartyNotices.txt"

cp "$ORT_EXTRACT/${ORT_NAME}/lib/libonnxruntime.${ORT_VERSION}.dylib" \
  "$CONTENTS/Frameworks/libonnxruntime.dylib"
chmod 755 "$CONTENTS/Frameworks/libonnxruntime.dylib"
install_name_tool -id "@loader_path/libonnxruntime.dylib" \
  "$CONTENTS/Frameworks/libonnxruntime.dylib"

cp "$ORT_EXTRACT/${ORT_NAME}/LICENSE" "$CONTENTS/Resources/ONNX-LICENSE.txt"
cp "$ORT_EXTRACT/${ORT_NAME}/ThirdPartyNotices.txt" "$CONTENTS/Resources/ONNX-NOTICES.txt"
cp "$ROOT/LICENSE" "$CONTENTS/Resources/LICENSE"
cp "$ROOT/assets/Phonalyze.icns" "$CONTENTS/Resources/Phonalyze.icns"
sed "s/@VERSION@/${VERSION}/g" "$SCRIPT_DIR/Info.plist.template" > "$CONTENTS/Info.plist"

IDENTITY="${CODESIGN_IDENTITY:--}"
codesign --force --options runtime --sign "$IDENTITY" "$CONTENTS/Frameworks/libonnxruntime.dylib"
codesign --force --options runtime \
  --entitlements "$SCRIPT_DIR/entitlements.plist" \
  --sign "$IDENTITY" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"

# Build ZIP archive preserving bundle metadata and symlinks.
ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP"

# Build compressed read-only DMG with Applications drag-install link.
mkdir -p "$DMG_STAGE"
cp -R "$APP" "$DMG_STAGE/Phonalyze.app"
ln -s /Applications "$DMG_STAGE/Applications"
hdiutil create -volname "Phonalyze" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG" >/dev/null

(
  cd "$DIST"
  shasum -a 256 "$(basename "$DMG")" "$(basename "$ZIP")" > SHA256SUMS-macOS.txt
  cat SHA256SUMS-macOS.txt
)
