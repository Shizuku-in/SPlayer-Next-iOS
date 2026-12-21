#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm build:ios-core
pnpm build:ios-web
export IPHONEOS_DEPLOYMENT_TARGET=16.0
export CARGO_TARGET_DIR="$PWD/target"
headers="$PWD/native/ios-runtime/include"
framework="$PWD/ios/build/SPlayerRuntime.xcframework"

# 仅向对应目标的 bindgen 传入 SDK，宿主构建脚本仍使用 macOS SDK
build_runtime() {
  local target=$1 sdk=$2 triple=$3
  local sysroot
  sysroot=$(xcrun --sdk "$sdk" --show-sdk-path)
  env "BINDGEN_EXTRA_CLANG_ARGS_${target//-/_}=--target=$triple -isysroot $sysroot" \
    cargo build --locked --release -p ios-runtime --target "$target"
}

build_runtime aarch64-apple-ios iphoneos arm64-apple-ios16.0
build_runtime aarch64-apple-ios-sim iphonesimulator arm64-apple-ios16.0-simulator
mkdir -p ios/build
rm -rf "$framework"
xcodebuild -create-xcframework \
  -library "$CARGO_TARGET_DIR/aarch64-apple-ios/release/libios_runtime.a" -headers "$headers" \
  -library "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/libios_runtime.a" -headers "$headers" \
  -output "$framework"
mkdir -p ios/build/Assets.xcassets/AppIcon.appiconset
cp public/icons/logo-icon-1024x1024.png ios/build/Assets.xcassets/AppIcon.appiconset/icon.png
cat > ios/build/Assets.xcassets/AppIcon.appiconset/Contents.json <<'JSON'
{"images":[{"filename":"icon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}
JSON
xcodegen generate --spec ios/App/project.yml
for sdk in iphoneos iphonesimulator; do
  xcodebuild -project ios/App/SPlayerProbe.xcodeproj -scheme SPlayerProbe -sdk "$sdk" \
    -configuration Release -derivedDataPath "$PWD/ios/build/$sdk" \
    ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO \
    CURRENT_PROJECT_VERSION="${GITHUB_RUN_NUMBER:-1}" build
done

# 真机与模拟器均为 arm64，打包前还需核对目标平台
app="$PWD/ios/build/iphoneos/Build/Products/Release-iphoneos/SPlayerProbe.app"
[[ "$(plutil -extract DTPlatformName raw "$app/Info.plist")" == iphoneos ]]
[[ -x "$app/SPlayerProbe" && -s "$app/ios-core.bundle.js" ]]
for resource in index.html app.js app.css; do
  [[ -s "$app/web/$resource" ]]
done
xcrun lipo "$app/SPlayerProbe" -verify_arch arm64
if [[ -e "$app/embedded.mobileprovision" || -d "$app/_CodeSignature" ]] || codesign -d "$app" 2>/dev/null; then
  echo "真机产物包含签名或描述文件，无法作为未签名 IPA 分发" >&2
  exit 1
fi

stage=$(mktemp -d "$PWD/ios/build/ipa.XXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/Payload"
cp -R "$app" "$stage/Payload/"
(cd "$stage" && zip -qry SPlayer-unsigned.ipa Payload)
unzip -tq "$stage/SPlayer-unsigned.ipa"
mv "$stage/SPlayer-unsigned.ipa" ios/build/
