#!/usr/bin/env bash
# Build libclosure (the Blocks runtime) as /usr/lib/system/libsystem_blocks.dylib, the way
# libclosure's Blocks.xcodeproj target "Blocks-dynamic" does (HAVE_OBJC=1 HAVE_UNWIND=1,
# data.m + generic_helpers.c + runtime.cpp + data.c, Blocks.alias, upward link to libobjc).
# Apple's libSystem.B.dylib re-exports it: apps import _Block_copy, _NSConcreteStackBlock...
# "from libSystem". Called by build.sh after libobjc.A.dylib exists.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
L="$SRC/libclosure"; O="$WORK/obj/blocks"; mkdir -p "$O" "$OUT/usr/lib/system"
F=(-target "$TARGET" -isysroot "$SDK" -arch arm64 -Os -g -fexceptions
   -DHAVE_OBJC=1 -DHAVE_UNWIND=1 -I"$WORK/objc-headers" -isystem "$WORK/include"
   -include "$WORK/include/lab-prefix.h" -Wno-availability)
"$CXX" "${F[@]}" -std=gnu++20 -fno-rtti -c "$L/runtime.cpp" -o "$O/runtime.o"
"$CC" "${F[@]}" -std=gnu17 -c "$L/generic_helpers.c" -o "$O/generic_helpers.o"
"$CC" "${F[@]}" -std=gnu17 -c "$L/data.c" -o "$O/data.o"
"$CC" "${F[@]}" -std=gnu17 -x objective-c -c "$L/data.m" -o "$O/data-objc.o"
"$CXX" -target "$TARGET" -isysroot "$SDK" -arch arm64 -dynamiclib -nostdlib++ \
  -install_name /usr/lib/system/libsystem_blocks.dylib -compatibility_version 1 -current_version 96 \
  -Wl,-alias_list,"$L/Blocks.alias" \
  -Wl,-upward_library,"$OUT/usr/lib/libobjc.A.dylib" \
  "$O/runtime.o" "$O/generic_helpers.o" "$O/data.o" "$O/data-objc.o" \
  -o "$OUT/usr/lib/system/libsystem_blocks.dylib.tmp" && mv -f "$OUT/usr/lib/system/libsystem_blocks.dylib.tmp" "$OUT/usr/lib/system/libsystem_blocks.dylib"
