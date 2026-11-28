#!/usr/bin/env bash
# The Swift overlay for Objective-C (/usr/lib/swift/libswiftObjectiveC.dylib: ObjCBool, Selector, NSObject's
# Equatable/Hashable conformance, autoreleasepool...) is OPEN SOURCE inside objc4 itself
# (objc4/ObjectiveC/ObjectiveC.swift, objc.xcodeproj target "ObjectiveC"). Built here with Xcode's swiftc for
# arm64 iOS with the target's flags (library evolution, -autolink-force-load, -module-link-name swiftObjectiveC,
# -runtime-compatibility-version none). One change: ObjectiveC.swift imports Apple's private clang module
# MachO_Private.dyld for one function (_dyld_get_dlopen_image_header, declared in the open dyld_priv.h);
# the copy imports a one-header module of our own that declares it (include/LabDyldShim).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
S="$WORK/swiftobjc"; rm -rf "$S"; mkdir -p "$S" "$OUT/usr/lib/swift"
sed 's/^import MachO_Private.dyld$/import LabDyldShim/' "$SRC/objc4/ObjectiveC/ObjectiveC.swift" > "$S/ObjectiveC.swift"
grep -q '^import LabDyldShim$' "$S/ObjectiveC.swift" || { echo "ObjectiveC.swift: import MachO_Private.dyld not found" >&2; exit 1; }
# It also imports objc4's own private clang module ObjectiveC_Private.objc_internal (open: runtime/objc-internal.h,
# runtime/ModulePrivate): installed here the way objc4's install phase does (usr/local/include/objc), with only
# the submodule the overlay imports.
mkdir -p "$S/privinc/objc"; cp "$SRC/objc4/runtime/objc-internal.h" "$S/privinc/objc/"
cat > "$S/privinc/module.modulemap" <<'EOF'
module ObjectiveC_Private [system] {
  explicit module objc_internal { header "objc/objc-internal.h" export * }
}
EOF
cd "$S"
xcrun -sdk iphoneos swiftc -target "$TARGET" -parse-as-library -module-name ObjectiveC -emit-library \
  -enable-library-evolution -O -Xcc -DOS_OBJECT_HAVE_OBJC_SUPPORT=0 -I "$OBJC_FRONT/include/LabDyldShim" -I "$S/privinc"\
  -autolink-force-load -module-link-name swiftObjectiveC -runtime-compatibility-version none \
  -Xlinker -install_name -Xlinker /usr/lib/swift/libswiftObjectiveC.dylib \
  -Xlinker -compatibility_version -Xlinker 1 -Xlinker -current_version -Xlinker 951.7 \
  "$S/ObjectiveC.swift" "$SRC/objc4/ObjectiveC/ObjectiveCRPathInstallName.c" -o "$OUT/usr/lib/swift/libswiftObjectiveC.dylib.tmp" && mv -f "$OUT/usr/lib/swift/libswiftObjectiveC.dylib.tmp" "$OUT/usr/lib/swift/libswiftObjectiveC.dylib"
echo "built usr/lib/swift/libswiftObjectiveC.dylib ($(nm -gU "$OUT/usr/lib/swift/libswiftObjectiveC.dylib" | wc -l | tr -d ' ') exports)"
