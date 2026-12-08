# Apple Public Source License 2.0 components

Source Code of the Covered Code below is available under the terms of the Apple Public Source License, Version 2.0 (`APPLE_LICENSE` in this folder).
The original source of each component is at the pinned tag and commit listed here; the source of our modifications is in this folder.

The site serves these components in executable form only (arm64 iOS Mach-O dylibs that run in the page's AArch64 engine):

| served file | built from |
|---|---|
| `engines/binary/runtime/system-image/usr/lib/libobjc-trampolines.dylib` | objc4 (the Objective-C runtime) |
| `engines/binary/runtime/system-image/usr/lib/libobjc.A.dylib` | objc4 (the Objective-C runtime) |
| `engines/binary/runtime/system-image/usr/lib/swift/libswiftObjectiveC.dylib` | objc4 (the Objective-C runtime) |
| `engines/binary/runtime/system-image/usr/lib/system/libsystem_blocks.dylib` | libclosure (the Blocks runtime) |
| `engines/binary/runtime/system-image/usr/lib/libobjc.A.dylib` | Private headers of dyld, libpthread, libplatform, Libc, xnu and libmalloc |
| `engines/binary/runtime/system-image/usr/lib/system/libsystem_blocks.dylib` | Private headers of dyld, libpthread, libplatform, Libc, xnu and libmalloc |
| `engines/binary/runtime/system-image/System/Library/Frameworks/Security.framework/Security` | Security (Apple's published source, parts adapted) |
| `engines/binary/runtime/system-image/usr/lib/system/liblab_tre.dylib` | TRE regular expressions as shipped in Apple's open-source libc (regex/TRE), with libc's regerror |

## objc4 (modified)
- objc4: https://github.com/apple-oss-distributions/objc4, tag `objc4-951.7`, commit `ebfe77e64331034c867285a95d3ac205203291d5`

- `objc4/patches/`: our changes to objc4, as patch files against the pinned commit (applied in name order by `objc-front-build/fetch-sources.sh`).
- `objc4/modified/`: every file those changes touch, in full, as compiled, each with a notice of the change and its date (APSL 2.0 section 2.2(b)):
  - `runtime/objc-config.h` (0001-lab.patch)
  - `runtime/objc-errors.mm` (0001-lab.patch)
  - `runtime/objc-opt.mm` (0001-lab.patch)
  - `runtime/objc-runtime-new.mm` (0001-lab.patch)
  - `runtime/objc-vm.h` (0001-lab.patch)
  - `runtime/objc-private.h` (0002-lab-selector-table.patch)
  - `runtime/objc-sel.mm` (0002-lab-selector-table.patch)
  - `runtime/objc-runtime-new.mm` (0002-lab-selector-table.patch)
  - `runtime/objc-private.h` (0003-lab-system-method-lists.patch)
  - `runtime/objc-os.mm` (0003-lab-system-method-lists.patch)
  - `runtime/objc-runtime-new.mm` (0003-lab-system-method-lists.patch)
  - `runtime/objc-cache.mm` (0003-lab-system-method-lists.patch)
  - `runtime/maptable.mm` (0004-lab-class-names.patch)
  - `runtime/objc-private.h` (0004-lab-class-names.patch)
  - `runtime/objc-runtime-new.mm` (0004-lab-class-names.patch)
  - `runtime/objc-runtime.mm` (0004-lab-class-names.patch)
  - `ObjectiveC/ObjectiveC.swift` (build-swift-objectivec.sh (sed))
- Settings of the build: `OBJC_LAB=1` and the prefix header `objc-front-build/include/lab-prefix.h`, which every objc4 and libclosure source is compiled with.

## libclosure (unmodified source, compiled with the build below)
- libclosure: https://github.com/apple-oss-distributions/libclosure, tag `libclosure-96`, commit `3668b0837f47be3cc1c404fb5e360f4ff178ca13`

## Private headers of other Apple open-source projects (unmodified, included at compile time only)
- dyld: https://github.com/apple-oss-distributions/dyld, tag `dyld-1378`, commit `fd8d0c4d52320ebf64db34f3cb280310d905c5ae`
- libpthread: https://github.com/apple-oss-distributions/libpthread, tag `libpthread-539.100.4`, commit `1f4f5265b319111142f1bf3a27d4484ef5a98314`
- libplatform: https://github.com/apple-oss-distributions/libplatform, tag `libplatform-375.120.2`, commit `b7ed7cf5cf7dd12b98672435db2225a860f199d8`
- Libc: https://github.com/apple-oss-distributions/Libc, tag `Libc-1752.120.2`, commit `4e34d0559e3a1b081afeb8604d9e204a1f31321d`
- xnu: https://github.com/apple-oss-distributions/xnu, tag `xnu-12377.121.6`, commit `ac9718fb1af618d5ce8678d0dc6e8a58f252216f`
- libmalloc: https://github.com/apple-oss-distributions/libmalloc, tag `libmalloc-812.100.31`, commit `c49dafa25f1efe8607701ae6014a663ad2ee437f`

The headers taken from each project are listed in `objc-front-build/stage-headers.sh`.

## The build (`objc-front-build/`)
The scripts that control the compilation of the executables above (APSL 2.0 section 1.8 counts them as part of the Source Code), the pin file they read, the
lab's own headers they compile with (`include/`: minimal declarations of what no open release provides as a header, each file says why) and the two lab
sources linked into libobjc.A.dylib (`src/`). Build: `./fetch-sources.sh && ./build.sh` with Xcode's clang and the public iPhoneOS SDK (no Apple binary is
linked or copied); the outputs are `.work/out/usr/lib/...`. The site then strips local symbols (`strip -x`).
