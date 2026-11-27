# Common settings for build.sh and the test builds (source this file).
OBJC_FRONT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$OBJC_FRONT/.work"
SRC="$WORK/src"
SDK="$(xcrun -sdk iphoneos --show-sdk-path)"
TARGET="arm64-apple-ios17.0"
CC="$(xcrun -sdk iphoneos -f clang)"
CXX="$(xcrun -sdk iphoneos -f clang++)"
SWIFT_TC="${SWIFT_TC:-$HOME/Library/Developer/Toolchains/swift-6.4.3-RELEASE.xctoolchain}"
SWIFT_IOS_LIB="$SWIFT_TC/usr/lib/swift/iphoneos"
OUT="$WORK/out"            # built dylibs: out/usr/lib/libobjc.A.dylib, out/usr/lib/system/libsystem_blocks.dylib
