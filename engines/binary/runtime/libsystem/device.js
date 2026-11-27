// The virtual device's identity: ONE place for every value the lab's libSystem reports about the device and its OS (DEVICE-IDENTITY.md lists them for the
// owner's review). The OS version is a PROPOSAL pending the owner's decision: iOS 18.0, the newest release the lab's dyld version-set table reaches
// (AvailabilityVersions-151-patch: fall_2024 = iOS 18.0). An embedder may override fields (launch option `device`), never per app.
export const DEFAULT_DEVICE = Object.freeze({
  platform: 2,                     // PLATFORM_IOS (dyld_get_active_platform, LC_BUILD_VERSION numbering)
  osVersion: '18.0.0',             // _availability_version_check, os_system_version_get_current_version, sysctl kern.osproductversion, NSProcessInfo
  osBuild: 'LAB18A1',              // sysctl kern.osversion: a lab build label (not an Apple build number)
  kernelRelease: '24.0.0',         // sysctl kern.osrelease: the Darwin release of iOS 18.0
  kernelVersion: 'Darwin Kernel Version 24.0.0 (APK Web Lab virtual device)',
  machine: 'iPhone',               // sysctl hw.machine / hw.model: generic, no real model identifier
  hostname: 'localhost',
  cpuCount: 4, memoryBytes: 4n * 1024n * 1024n * 1024n, pageSize: 0x4000,
  hostUUID: '4C414230-0000-4000-8000-000000000001',   // gethostuuid (the foundation front's fixed lab value)
  uid: 501, gid: 501,
  diskBytes: 64n * 1024n ** 3n, diskFreeBytes: 32n * 1024n ** 3n, diskBlockSize: 4096,   // statfs / fstatfs of the data volume (a generic 64 GiB device, half free)
  timeZone: 'UTC',                 // the C library's zone; there is no /etc/localtime
});
export const packVersion = s => { const [a = 0, b = 0, c = 0] = String(s).split('.').map(Number); return (a << 16) | (b << 8) | c; };
