#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm build:ios-core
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
xcodegen generate --spec ios/App/project.yml
for sdk in iphoneos iphonesimulator; do
  xcodebuild -project ios/App/SPlayerProbe.xcodeproj -scheme SPlayerProbe -sdk "$sdk" \
    -configuration Release -derivedDataPath "$PWD/ios/build/$sdk" \
    ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO build
done
