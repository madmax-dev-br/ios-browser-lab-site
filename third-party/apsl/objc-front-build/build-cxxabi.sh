#!/usr/bin/env bash
# Feasibility build (no CMake on this Mac: the source lists of llvm-project's CMakeLists, compiled
# directly): LLVM libunwind as /usr/lib/system/libunwind.dylib (libSystem re-exports it on a device)
# and libc++abi as /usr/lib/libc++abi.dylib, arm64 iOS, from llvm-project llvmorg-19.1.7 (sparse clone,
# ./fetch-sources.sh llvm-project). libobjc's @throw/@catch (objc_exception_throw ->
# __cxa_allocate_exception/__cxa_throw -> _Unwind_RaiseException) needs both.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
L="$SRC/llvm-project"; O="$WORK/obj/cxxabi"; rm -rf "$O"; mkdir -p "$O/unwind" "$O/abi" "$OUT/usr/lib/system"
[ -d "$L/libcxxabi/src" ] || { echo "run ./fetch-sources.sh llvm-project first" >&2; exit 1; }
B=(-target "$TARGET" -isysroot "$SDK" -arch arm64 -Os -g -fPIC -fvisibility-inlines-hidden)

# libunwind (libunwind/src/CMakeLists.txt: LIBUNWIND_SOURCES for Apple)
UW=(-I"$L/libunwind/include" -D_LIBUNWIND_IS_NATIVE_ONLY -DNDEBUG -funwind-tables)
for f in libunwind.cpp; do "$CXX" "${B[@]}" "${UW[@]}" -std=c++17 -fno-exceptions -fno-rtti -nostdinc++ -I"$SDK/usr/include/c++/v1" -c "$L/libunwind/src/$f" -o "$O/unwind/${f%.*}.o"; done
for f in UnwindLevel1.c UnwindLevel1-gcc-ext.c; do "$CC" "${B[@]}" "${UW[@]}" -std=c99 -c "$L/libunwind/src/$f" -o "$O/unwind/${f%.*}.o"; done
for f in UnwindRegistersRestore.S UnwindRegistersSave.S; do "$CC" "${B[@]}" "${UW[@]}" -c "$L/libunwind/src/$f" -o "$O/unwind/${f%.*}.o"; done
# compiler-rt's __gcc_personality_v0 (compiler-rt/lib/builtins/gcc_personality_v0.c): the personality of C frames compiled with -fexceptions
# (libclosure's libsystem_blocks.dylib imports it from libSystem). On a device it comes from libcompiler_rt.dylib, which libSystem re-exports; here
# libunwind.dylib, which the lab's libSystem also re-exports, carries it.
"$CC" "${B[@]}" "${UW[@]}" -std=c11 -I"$L/compiler-rt/lib/builtins" -c "$L/compiler-rt/lib/builtins/gcc_personality_v0.c" -o "$O/unwind/gcc_personality_v0.o"
"$CXX" "${B[@]}" -dynamiclib -nostdlib++ -install_name /usr/lib/system/libunwind.dylib -compatibility_version 1 -current_version 1900 \
  "$O/unwind/"*.o -o "$OUT/usr/lib/system/libunwind.dylib.tmp" && mv -f "$OUT/usr/lib/system/libunwind.dylib.tmp" "$OUT/usr/lib/system/libunwind.dylib"

# libc++abi (libcxxabi/src/CMakeLists.txt: LIBCXXABI_SOURCES with exceptions on, for APPLE: no cxa_thread_atexit.cpp; cxa_noexception.cpp is the
# no-exceptions variant). The SDK's libc++ headers (configured __config_site) are used for the C++ library parts.
# libc++abi 19 includes one libc++-internal header the SDK's (newer) libc++ no longer has: take it from the
# same llvm-project tag (libcxx/include/__memory/aligned_alloc.h) into a one-file shim directory.
mkdir -p "$O/shim/__memory"; cp "$L/libcxx/include/__memory/aligned_alloc.h" "$O/shim/__memory/"
AB=(-I"$L/libcxxabi/include" -I"$L/libcxxabi/src" -I"$L/libunwind/include" -I"$L/libcxx/src" -I"$O/shim"
    -D_LIBCXXABI_BUILDING_LIBRARY -D_LIBCPP_BUILDING_LIBRARY -DLIBCXXABI_USE_LLVM_UNWINDER=0 -DNDEBUG
    -D_LIBCPP_DISABLE_EXTERN_TEMPLATE -std=c++20 -fexceptions -frtti -funwind-tables -Wno-user-defined-literals)
for f in abort_message.cpp cxa_aux_runtime.cpp cxa_default_handlers.cpp cxa_demangle.cpp cxa_exception.cpp \
         cxa_exception_storage.cpp cxa_guard.cpp cxa_handlers.cpp cxa_personality.cpp \
         cxa_vector.cpp cxa_virtual.cpp fallback_malloc.cpp private_typeinfo.cpp stdlib_exception.cpp \
         stdlib_new_delete.cpp stdlib_stdexcept.cpp stdlib_typeinfo.cpp; do
  "$CXX" "${B[@]}" "${AB[@]}" -c "$L/libcxxabi/src/$f" -o "$O/abi/${f%.*}.o" &
done
wait
n=$(ls "$O/abi/"*.o | wc -l | tr -d ' '); [ "$n" = 17 ] || { echo "libc++abi: $n of 17 objects compiled" >&2; exit 1; }
"$CXX" "${B[@]}" -dynamiclib -nostdlib++ -install_name /usr/lib/libc++abi.dylib -compatibility_version 1 -current_version 1900 \
  "$O/abi/"*.o "$OUT/usr/lib/system/libunwind.dylib" -o "$OUT/usr/lib/libc++abi.dylib.tmp" && mv -f "$OUT/usr/lib/libc++abi.dylib.tmp" "$OUT/usr/lib/libc++abi.dylib"
echo "built: usr/lib/system/libunwind.dylib usr/lib/libc++abi.dylib"
