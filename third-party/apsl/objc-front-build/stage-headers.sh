#!/usr/bin/env bash
# Stage the private headers objc4 and libclosure include but the public iOS SDK lacks.
# Every header comes from a pinned OPEN-SOURCE release (upstream-sources.json) or from
# include/ in this directory (our own minimal declarations, each file says why).
# Output: .work/include (deleted and re-created).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
inc="$WORK/include"
rm -rf "$inc"; mkdir -p "$inc"

take() { # <source>/<path-in-source> <dest-path-under-include>
  local from="$SRC/$1" to="$inc/$2"
  [ -f "$from" ] || { echo "missing $from" >&2; exit 1; }
  mkdir -p "$(dirname "$to")"; cp "$from" "$to"
}

# dyld (dyld-1378)
take dyld/include/mach-o/dyld_priv.h              mach-o/dyld_priv.h
take dyld/include/objc-shared-cache.h             objc-shared-cache.h
# libpthread
take libpthread/private/pthread/tsd_private.h     pthread/tsd_private.h
take libpthread/private/pthread/spinlock_private.h pthread/spinlock_private.h
# libplatform
take libplatform/private/os/lock_private.h        os/lock_private.h
take libplatform/private/os/once_private.h        os/once_private.h
take libplatform/private/_simple.h                _simple.h
# xnu (user-space headers from libsyscall / libkern / bsd)
take xnu/libsyscall/os/tsd.h                      os/tsd.h
take xnu/libkern/os/base_private.h                os/base_private.h
take xnu/libkern/os/reason_private.h              os/reason_private.h
take xnu/libsyscall/os/thread_self_restrict.h     os/thread_self_restrict.h
take xnu/bsd/sys/reason.h                         sys/reason.h
take xnu/osfmk/kern/restartable.h                 kern/restartable.h
take xnu/osfmk/mach/shared_region.h               mach/shared_region.h
take xnu/osfmk/machine/cpu_capabilities.h          machine/cpu_capabilities.h
take xnu/osfmk/arm/cpu_capabilities.h              arm/cpu_capabilities.h
take xnu/osfmk/i386/cpu_capabilities.h             i386/cpu_capabilities.h
# Libc
take Libc/os/variant_private.h                    os/variant_private.h
take Libc/os/linker_set.h                         os/linker_set.h
# libmalloc
take libmalloc/private/malloc_private.h           malloc_private.h
take libmalloc/private/malloc_type_private.h      malloc_type_private.h
# libclosure
take libclosure/Block_private.h                   Block_private.h

# our own minimal declarations (override / fill what no open release provides as a header)
cp -R "$OBJC_FRONT/include/." "$inc/"
echo "headers staged in $inc ($(find "$inc" -type f | wc -l | tr -d ' ') files)"

# objc4's own headers, installed as <objc/...> the way objc4's install phase does
# (public + private headers in one directory, searched before the SDK's copy).
mkdir -p "$WORK/objc-headers/objc"
rm -f "$WORK/objc-headers/objc/"*.h
cp "$SRC/objc4/runtime/"*.h "$SRC/objc4/runtime/OldClasses.subproj/List.h" "$WORK/objc-headers/objc/"
