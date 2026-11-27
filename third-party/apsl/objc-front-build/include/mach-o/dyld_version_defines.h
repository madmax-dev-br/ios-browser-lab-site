/* Own minimal version of the header dyld_priv.h includes when present. Apple generates the
 * real one from an internal version table that is not in the open dyld release; only the
 * constants objc4/libclosure use are defined here.
 *
 * Platform versions use dyld's public encoding: {PLATFORM_*, 0xXXXXYYZZ = X.Y.Z}.
 * Version SETS (dyld_fall_20xx_os_versions) are written already mapped to iOS, which is
 * exactly what dyld's APIs::mapFromVersionSet() computes on an iOS process (iOS 12.0 for
 * fall 2018, iOS 14.0 for fall 2020; same table as xnu's proc_2020_fall_os_sdk_or_later).
 * So the host's dyld_program_sdk_at_least() only ever sees {platform, version} pairs,
 * never the 0xffffffff set marker. */
#ifndef _DYLD_VERSION_DEFINES_H_
#define _DYLD_VERSION_DEFINES_H_
#define _LAB_DYLD_V(p, maj, min) ({ (dyld_build_version_t){ (p), (uint32_t)(((maj) << 16) | ((min) << 8)) }; })
/* PLATFORM_MACOS=1 IOS=2 TVOS=3 WATCHOS=4 BRIDGEOS=5 (mach-o/loader.h) */
#define dyld_platform_version_macOS_10_11   _LAB_DYLD_V(1, 10, 11)
#define dyld_platform_version_macOS_10_12   _LAB_DYLD_V(1, 10, 12)
#define dyld_platform_version_macOS_10_13   _LAB_DYLD_V(1, 10, 13)
#define dyld_platform_version_iOS_10_0      _LAB_DYLD_V(2, 10, 0)
#define dyld_platform_version_tvOS_10_0     _LAB_DYLD_V(3, 10, 0)
#define dyld_platform_version_watchOS_3_0   _LAB_DYLD_V(4, 3, 0)
#define dyld_platform_version_bridgeOS_2_0  _LAB_DYLD_V(5, 2, 0)
#define dyld_fall_2018_os_versions          _LAB_DYLD_V(2, 12, 0)
#define dyld_fall_2020_os_versions          _LAB_DYLD_V(2, 14, 0)
#endif
