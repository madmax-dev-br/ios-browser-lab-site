/* Own one-function module for objc4 ObjectiveC.swift (replaces the private MachO_Private.dyld clang module);
 * the declaration is the one in the open dyld release, dyld/include/mach-o/dyld_priv.h. */
#include <mach-o/loader.h>
extern const struct mach_header *_dyld_get_dlopen_image_header(void *handle);
