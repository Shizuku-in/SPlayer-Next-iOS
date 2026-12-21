#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# test 模式由后续 xcodebuild test 一次完成模拟器编译和启动
mode=${1:-all}
case "$mode" in
  all) sdks=(iphoneos iphonesimulator) ;;
  device|test) sdks=(iphoneos) ;;
  *) echo "用法: bash ios/build.sh [all|device|test]" >&2; exit 2 ;;
esac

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
  libraries+=(-library "$CARGO_TARGET_DIR/$target/release/libios_runtime.a" -headers "$headers")
}

app="$PWD/ios/build/iphoneos/Build/Products/Release-iphoneos/SPlayerProbe.app"
if [[ "$mode" == device && "${IOS_APP_CACHED:-}" == true ]]; then
  # 命中精确的原生构建缓存时，完整替换本次生成的界面和业务包
  rm -rf "$app/web"
  cp -R ios/dist/web "$app/web"
  cp ios/dist/ios-core.bundle.js "$app/"
  plutil -replace CFBundleVersion -string "${GITHUB_RUN_NUMBER:-1}" "$app/Info.plist"
else
  if [[ "${IOS_RUNTIME_CACHED:-}" != true || ! -s "$framework/Info.plist" ]]; then
    libraries=()
    build_runtime aarch64-apple-ios iphoneos arm64-apple-ios16.0
    if [[ "$mode" != device ]]; then
      build_runtime aarch64-apple-ios-sim iphonesimulator arm64-apple-ios16.0-simulator
    fi
    mkdir -p ios/build
    rm -rf "$framework"
    xcodebuild -create-xcframework "${libraries[@]}" -output "$framework"
  fi
  mkdir -p ios/build/Assets.xcassets/AppIcon.appiconset
  cp public/icons/logo-icon-1024x1024.png ios/build/Assets.xcassets/AppIcon.appiconset/icon.png
  cat > ios/build/Assets.xcassets/AppIcon.appiconset/Contents.json <<'JSON'
{"images":[{"filename":"icon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}
JSON
  xcodegen generate --spec ios/App/project.yml
  for sdk in "${sdks[@]}"; do
    xcodebuild -project ios/App/SPlayerProbe.xcodeproj -scheme SPlayerProbe -sdk "$sdk" \
      -configuration Release -derivedDataPath "$PWD/ios/build/$sdk" \
      ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO \
      CURRENT_PROJECT_VERSION="${GITHUB_RUN_NUMBER:-1}" build
  done
fi

# 真机与模拟器均为 arm64，打包前还需核对目标平台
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
