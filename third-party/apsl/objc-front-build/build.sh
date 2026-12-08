#!/usr/bin/env bash
# Build the open-source Objective-C runtime (objc4) and Blocks runtime (libclosure) as
# arm64 iOS Mach-O dylibs, plain arm64 (no arm64e/ptrauth), with Xcode's clang against
# the PUBLIC iOS SDK. Sources: ./fetch-sources.sh (pinned, patched). Outputs:
#   .work/out/usr/lib/libobjc.A.dylib              install name /usr/lib/libobjc.A.dylib
#   .work/out/usr/lib/libobjc-trampolines.dylib    (dlopen'ed by imp_implementationWithBlock)
#   .work/out/usr/lib/system/libsystem_blocks.dylib (libclosure; libSystem re-exports it)
#   .work/out/usr/lib/swift/libswiftObjectiveC.dylib (objc4/ObjectiveC/ObjectiveC.swift)
#   .work/out/usr/lib/system/libunwind.dylib, .work/out/usr/lib/libc++abi.dylib (LLVM, build-cxxabi.sh)
# Then regenerates NEEDED-FROM-HOST.md. .work/out is a system-image root (../macho/run.mjs --system).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
[ -d "$SRC/objc4/runtime" ] || { echo "run ./fetch-sources.sh first" >&2; exit 1; }
"$OBJC_FRONT/stage-headers.sh"

OBJ="$WORK/obj"; rm -rf "$OBJ"; mkdir -p "$OBJ/objc" "$OBJ/tramp" "$OBJ/blocks" "$OUT/usr/lib/system"
R="$SRC/objc4/runtime"
# objc-probes.h from objc-probes.d (as Xcode's dtrace build rule does); the probes are compiled
# out with DTRACE_PROBES_DISABLED=1 (no DTrace in the lab), the header is still needed.
mkdir -p "$WORK/gen"; dtrace -h -s "$R/objc-probes.d" -o "$WORK/gen/objc-probes.h"

# +lse: the LSE atomics (CAS, LDADD, SWP, ...) as Apple's arm64e system libraries have them; the engine runs them exactly (../macho/tests/lse.test.mjs)
COMMON=(-target "$TARGET" -isysroot "$SDK" -arch arm64 -Os -g -Xclang -target-feature -Xclang +lse
  -fvisibility=hidden -fno-common -fstrict-aliasing
  -DNDEBUG=1 -DOS_OBJECT_USE_OBJC=0 -DOBJC_LAB=1 -DDTRACE_PROBES_DISABLED=1
  -isystem "$WORK/include" -include "$WORK/include/lab-prefix.h" -Wno-availability)
OBJC_INC=(-I"$R" -I"$R/Threading" -I"$WORK/objc-headers" -I"$WORK/gen")
OBJC_FLAGS=(-fdollars-in-identifiers -fno-objc-convert-messages-to-runtime-calls
  -fno-objc-msgsend-selector-stubs -fobjc-exceptions -momit-leaf-frame-pointer)
CXXFLAGS=(-std=gnu++20 -fno-exceptions -fno-rtti -fvisibility-inlines-hidden
  '-D_LIBCPP_VISIBLE=' -fno-typed-cxx-new-delete)

# objc4's own source list for the libobjc target (objc.xcodeproj, target "objc", arm64 iOS:
# the i386/x86_64/arm32/simulator assembly files and the mac-i386 dummy are excluded there too).
MM="hashtable2.mm maptable.mm objc-auto.mm objc-cache.mm objc-class.mm objc-errors.mm
  objc-exception.mm objc-file.mm objc-initialize.mm objc-layout.mm objc-load.mm
  objc-loadmethod.mm objc-lockdebug.mm objc-runtime-new.mm objc-runtime.mm objc-sel.mm
  objc-sync.mm objc-typeencoding.mm Object.mm Protocol.mm objc-accessors.mm
  objc-references.mm objc-os.mm objc-block-trampolines.mm objc-weak.mm NSObject.mm
  objc-opt.mm objc-zalloc.mm"
for f in $MM; do
  "$CXX" "${COMMON[@]}" "${OBJC_INC[@]}" "${OBJC_FLAGS[@]}" "${CXXFLAGS[@]}" -x objective-c++ \
    -c "$R/$f" -o "$OBJ/objc/${f%.*}.o" &
done
"$CC" "${COMMON[@]}" "${OBJC_INC[@]}" "${OBJC_FLAGS[@]}" -std=gnu17 -x objective-c \
  -c "$R/objc-magicsel.m" -o "$OBJ/objc/objc-magicsel.o" &
for s in retain-release-helpers-arm64.s objc-sel-table.s Messengers.subproj/objc-msg-arm64.s; do
  "$CC" "${COMMON[@]}" "${OBJC_INC[@]}" -c "$R/$s" -o "$OBJ/objc/$(basename "${s%.*}").o" &
done
"$CC" "${COMMON[@]}" -std=gnu17 -c "$OBJC_FRONT/src/lab-crashreporter.c" -o "$OBJ/objc/lab-crashreporter.o" &
"$CXX" "${COMMON[@]}" "${CXXFLAGS[@]}" -c "$OBJC_FRONT/src/lab-libcxx-verbose-abort.cpp" -o "$OBJ/objc/lab-libcxx-verbose-abort.o" &
wait
n=$(ls "$OBJ/objc/"*.o | wc -l | tr -d ' ')
[ "$n" = 34 ] || { echo "expected 34 objects, got $n (a compile failed above)" >&2; exit 1; }

# libobjc.A.dylib: link flags of objc.xcodeproj for iphoneos (-lc++abi, segment alignment,
# __objc_data alignment, unexported symbols, upward link to libswiftCore for swift_retain/
# swift_release), minus -weak-lRosetta (OBJC_USE_ROSETTA is off) and -lCrashReporterClient
# (src/lab-crashreporter.c instead).
"$CXX" -target "$TARGET" -isysroot "$SDK" -arch arm64 -dynamiclib \
  -install_name /usr/lib/libobjc.A.dylib -compatibility_version 1 -current_version 228 \
  -Wl,-unexported_symbols_list,"$SRC/objc4/unexported_symbols" \
  -Wl,-segalign,0x4000 -Wl,-sectalign,__DATA,__objc_data,0x1000 -Wl,-headerpad,0x100 \
  -Wl,-init_offsets -nostdlib++ -lc++abi \
  -Wl,-upward_library,"$SWIFT_IOS_LIB/libswiftCore.dylib" \
  -Wl,-U,__dyld_lab_register_selector -Wl,-U,__dyld_lab_selrefs_uniqued -Wl,-not_for_dyld_shared_cache \
  "$OBJ/objc/"*.o -o "$OUT/usr/lib/libobjc.A.dylib.tmp" && mv -f "$OUT/usr/lib/libobjc.A.dylib.tmp" "$OUT/usr/lib/libobjc.A.dylib"   # -U: the lab loader's selector table (patches/objc4/0002), bound by flat lookup to the lab libSystem

# libobjc-trampolines.dylib (objc.xcodeproj target "objc-trampolines")
"$CC" "${COMMON[@]}" "${OBJC_INC[@]}" -c "$R/objc-blocktramps-arm64.s" -o "$OBJ/tramp/objc-blocktramps-arm64.o"
"$CC" -target "$TARGET" -isysroot "$SDK" -arch arm64 -dynamiclib \
  -install_name /usr/lib/libobjc-trampolines.dylib -Wl,-segalign,0x4000 \
  "$OBJ/tramp/objc-blocktramps-arm64.o" -o "$OUT/usr/lib/libobjc-trampolines.dylib.tmp" && mv -f "$OUT/usr/lib/libobjc-trampolines.dylib.tmp" "$OUT/usr/lib/libobjc-trampolines.dylib"

# libsystem_blocks.dylib (libclosure)
"$OBJC_FRONT/build-libclosure.sh"

# libswiftObjectiveC.dylib (objc4's own ObjectiveC.swift overlay)
"$OBJC_FRONT/build-swift-objectivec.sh"
# LLVM libunwind + libc++abi (for @try/@catch), when the sparse llvm-project clone is there
if [ -d "$SRC/llvm-project/libcxxabi" ]; then "$OBJC_FRONT/build-cxxabi.sh"; else echo "(skipping libunwind/libc++abi: ./fetch-sources.sh llvm-project)"; fi

node "$OBJC_FRONT/inventory.mjs" needed
echo "built: $(cd "$OUT" && find . -name '*.dylib' | sort | tr '\n' ' ')"
