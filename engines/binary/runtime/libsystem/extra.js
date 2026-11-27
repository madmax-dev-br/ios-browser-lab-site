// Functions the open CoreFoundation, Foundation and SwiftUI builds call, moved here from the abi and foundation fronts' host additions
// (../abi/host-additions/libsystem-additions.mjs, ../foundation/host-additions/foundation-host.mjs), with the semantics of the system they belong to:
// libpthread, libkern OSAtomic/OSSpinLock, libsystem_c, libmalloc zones, libsystem_kernel (proc_info, kdebug), libuuid, CommonCrypto's SHA-1.
// The virtual device: uid/gid 501, one heap, no fork, no kernel trace buffer, the C library's time zone is UTC (zone rules are ICU's business in CF).
import { tolerate } from './tolerant.js';
import { APKError } from '../engine/apk-error.js';
import { BLOCKED } from '../engine/cpu.js';
import { n, s32, u32, setErrno, E } from './libc.js';

import { packVersion } from './device.js';
import { VERSION_SETS } from './version-sets.js';

export function addExtra(lib, data, ctx) {
  const LAB_DEVICE = ctx.device;   // libsystem/device.js
  // ---- libpthread
  lib.pthread_main_thread_np = p => { const t = [...p.threads.threads.values()].find(r => r.main); return t ? p.threads.selfOf(t) : 0; };   // the main thread's pthread_t
  lib.pthread_getugid_np = () => 3;   // ESRCH: no per-thread credentials were assumed (pthread_setugid_np never ran), as xnu answers; callers use geteuid/getegid
  lib.pthread_cond_signal_thread_np = (p, c) => lib.pthread_cond_broadcast(p, c);   // waking every waiter is valid: a condition wait may wake spuriously
  lib.pthread_atfork = (p, c) => { (ctx.atfork ??= []).push([n(c, 0), n(c, 1), n(c, 2)]); return 0; };   // recorded; the process never forks
  // ---- libkern OSAtomic / OSSpinLock: a lab function is never interrupted by the green threads, so each read-modify-write is atomic as on a device
  const rd32 = (p, a) => p.memory.readU32(a) | 0, wr32 = (p, a, v) => p.memory.writeU32(a, v >>> 0), r32 = v => BigInt.asUintN(64, BigInt(v | 0));
  lib.OSAtomicAdd32 = lib.OSAtomicAdd32Barrier = (p, c) => { const a = n(c, 1), v = (rd32(p, a) + s32(c, 0)) | 0; wr32(p, a, v); return r32(v); };
  lib.OSAtomicIncrement32 = lib.OSAtomicIncrement32Barrier = (p, c) => { const a = n(c, 0), v = (rd32(p, a) + 1) | 0; wr32(p, a, v); return r32(v); };
  lib.OSAtomicDecrement32 = lib.OSAtomicDecrement32Barrier = (p, c) => { const a = n(c, 0), v = (rd32(p, a) - 1) | 0; wr32(p, a, v); return r32(v); };
  lib.OSAtomicOr32 = lib.OSAtomicOr32Barrier = (p, c) => { const a = n(c, 1), v = rd32(p, a) | s32(c, 0); wr32(p, a, v); return r32(v); };
  lib.OSAtomicAnd32 = lib.OSAtomicAnd32Barrier = (p, c) => { const a = n(c, 1), v = rd32(p, a) & s32(c, 0); wr32(p, a, v); return r32(v); };
  lib.OSAtomicAdd64 = lib.OSAtomicAdd64Barrier = (p, c) => { const a = n(c, 1), v = BigInt.asUintN(64, p.memory.read64(a) + c.x[0]); p.memory.write64(a, v); return v; };
  lib.OSAtomicIncrement64 = lib.OSAtomicIncrement64Barrier = (p, c) => { const a = n(c, 0), v = BigInt.asUintN(64, p.memory.read64(a) + 1n); p.memory.write64(a, v); return v; };
  lib.OSAtomicDecrement64 = lib.OSAtomicDecrement64Barrier = (p, c) => { const a = n(c, 0), v = BigInt.asUintN(64, p.memory.read64(a) - 1n); p.memory.write64(a, v); return v; };
  lib.OSAtomicCompareAndSwap32 = lib.OSAtomicCompareAndSwap32Barrier = lib.OSAtomicCompareAndSwapInt = lib.OSAtomicCompareAndSwapIntBarrier = (p, c) => { const a = n(c, 2); if (rd32(p, a) === s32(c, 0)) { wr32(p, a, s32(c, 1)); return 1; } return 0; };
  lib.OSAtomicCompareAndSwapPtr = lib.OSAtomicCompareAndSwapPtrBarrier = lib.OSAtomicCompareAndSwap64 = lib.OSAtomicCompareAndSwap64Barrier = lib.OSAtomicCompareAndSwapLong = lib.OSAtomicCompareAndSwapLongBarrier =
    (p, c) => { const a = n(c, 2); if (p.memory.read64(a) === c.x[0]) { p.memory.write64(a, c.x[1]); return 1; } return 0; };
  lib.OSMemoryBarrier = () => {};
  lib.OSSpinLockTry = (p, c) => { const a = n(c, 0); if (rd32(p, a)) return 0; wr32(p, a, 1); return 1; };
  lib.OSSpinLockLock = (p, c) => { const a = n(c, 0); const got = p.threads.wait(c, () => rd32(p, a) === 0, { what: () => `an OSSpinLock at ${p.describe(a)}` }); if (got === BLOCKED) return BLOCKED; wr32(p, a, 1); };   // a held lock: the thread waits (a device spins)
  lib.OSSpinLockUnlock = (p, c) => { wr32(p, n(c, 0), 0); p.threads.wake(); };
  // ---- libsystem_c / libsystem_kernel pieces
  lib.flsl = lib.flsll = (p, c) => { const v = BigInt.asUintN(64, c.x[0]); return v === 0n ? 0 : v.toString(2).length; };
  lib.fls = (p, c) => { const v = u32(c, 0); return v === 0 ? 0 : 32 - Math.clz32(v); };
  lib.ffs = lib.ffsl = lib.ffsll = (p, c) => { const v = BigInt.asUintN(64, c.x[0]); if (v === 0n) return 0; let i = 1; for (let x = v; !(x & 1n); x >>= 1n) i++; return i; };
  lib.div = (p, c) => { const a = s32(c, 0), b = s32(c, 1), q = Math.trunc(a / b), r = a - q * b; return BigInt.asUintN(64, (BigInt(r >>> 0) << 32n) | BigInt(q >>> 0)); };   // div_t { quot, rem } in X0
  lib.getcwd = (p, c) => { const b = new TextEncoder().encode((ctx.cwd ?? '/') + '\0'); let buf = n(c, 0); const size = n(c, 1); if (!buf) buf = p.malloc(Math.max(size, b.length)); else if (size < b.length) { setErrno(p, E.RANGE); return 0; } p.memory.copyIn(buf, b); return buf; };
  lib.gethostname = (p, c) => { const b = new TextEncoder().encode('localhost\0'); if (n(c, 1) < b.length) return setErrno(p, 63); p.memory.copyIn(n(c, 0), b); return 0; };   // ENAMETOOLONG
  lib.gethostuuid = (p, c) => { const hex = LAB_DEVICE.hostUUID.replace(/-/g, ''), b = new Uint8Array(16); for (let i = 0; i < 16; i++) b[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16); p.memory.copyIn(n(c, 0), b); return 0; };
  lib.proc_pidinfo = (p, c) => {   // PROC_PIDT_SHORTBSDINFO (13) of this process only (struct proc_bsdshortinfo, 64 bytes); other flavors ENOTSUP
    const pid = s32(c, 0), flavor = s32(c, 1), buf = n(c, 3), size = s32(c, 4), mem = p.memory;
    if (flavor !== 13 || (pid !== p.pid && pid !== 0)) { setErrno(p, E.NOTSUP); return 0; }
    if (size < 64) { setErrno(p, E.NOMEM); return 0; }
    mem.fill(buf, 0, 64); mem.writeU32(buf, p.pid); mem.writeU32(buf + 4, 1); mem.writeU32(buf + 8, p.pid); mem.writeU32(buf + 12, 2);   // pid, ppid, pgid, status SRUN
    mem.copyIn(buf + 16, new TextEncoder().encode(ctx.prognameStr ? p.readString(ctx.prognameStr).slice(0, 15) : ''));
    for (let i = 0; i < 6; i++) mem.writeU32(buf + 36 + 4 * i, i % 2 ? LAB_DEVICE.gid : LAB_DEVICE.uid);   // pbsi_flags 0 (not traced); uid, gid, ruid, rgid, svuid, svgid
    return 64;
  };
  lib.kdebug_is_enabled = () => 0; lib.kdebug_trace = () => 0; lib.kdebug_signpost = lib.kdebug_signpost_start = lib.kdebug_signpost_end = () => 0;   // no kernel trace buffer
  // ---- typed allocation (zones: libsystem/malloc-zones.js)
  lib.malloc_type_malloc = (p, c) => p.malloc(n(c, 0));
  lib.malloc_type_calloc = (p, c) => { const s = n(c, 0) * n(c, 1), a = p.malloc(s); if (s) p.memory.fill(a, 0, s); return a; };
  lib.malloc_type_realloc = (p, c) => lib.realloc(p, c);
  lib.malloc_type_free = (p, c) => { p.free(n(c, 0)); };
  lib.malloc_type_aligned_alloc = (p, c) => p.malloc(n(c, 1), Math.max(16, n(c, 0)));
  lib.malloc_type_posix_memalign = (p, c) => lib.posix_memalign(p, c);
  // ---- libuuid (random UUIDs from the process's random source, RFC 4122 version 4)
  const randomUUID = (p, at) => { const b = new Uint8Array(16); globalThis.crypto.getRandomValues(b); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80; p.memory.copyIn(at, b); };
  lib.uuid_generate_random = lib.uuid_generate = (p, c) => { randomUUID(p, n(c, 0)); };
  lib.uuid_generate_time = (p, c) => { randomUUID(p, n(c, 0)); tolerate(p, 'uuid_generate_time'); };
  // uuid_parse / uuid_unparse*: Darwin's libc (the foundation front's implementation, checked against Darwin): exactly 36 characters, '-' at 8, 13, 18, 23, hex of
  // either case elsewhere, else -1; uuid_unparse writes upper case as Darwin's does, uuid_unparse_lower lower case
  lib.uuid_parse = (p, c) => {
    const s = p.readString(n(c, 0)), out = n(c, 1); if (s.length !== 36) return BigInt.asUintN(64, -1n);
    const bytes = new Uint8Array(16); let k = 0;
    for (let i = 0; i < 36; i++) { if (i === 8 || i === 13 || i === 18 || i === 23) { if (s[i] !== '-') return BigInt.asUintN(64, -1n); continue; } if (!/[0-9a-fA-F]/.test(s[i]) || !/[0-9a-fA-F]/.test(s[i + 1] ?? '')) return BigInt.asUintN(64, -1n); bytes[k++] = parseInt(s.slice(i, i + 2), 16); i++; }
    p.memory.copyIn(out, bytes); return 0;
  };
  const unparse = upper => (p, c) => { const h = [...p.memory.bytes(n(c, 0), 16)].map(x => x.toString(16).padStart(2, '0')).join(''), s = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; p.memory.copyIn(n(c, 1), new TextEncoder().encode((upper ? s.toUpperCase() : s) + '\0')); };
  lib.uuid_unparse = lib.uuid_unparse_upper = unparse(true); lib.uuid_unparse_lower = unparse(false);
  // ---- the OS version (libsystem/device.js): `if #available` (_availability_version_check: { uint32 platform; uint32 version } entries; an entry for another platform
  // does not apply to this device; a version set (platform 0xffffffff) is mapped through the version-set table) and os_system_version_get_current_version
  const osVersion = packVersion(LAB_DEVICE.osVersion);
  lib._availability_version_check = (p, c) => {
    const count = n(c, 0), base = n(c, 1);
    for (let i = 0; i < count; i++) {
      const platform = p.memory.readU32(base + 8 * i), version = p.memory.readU32(base + 8 * i + 4);
      if (platform === 0xffffffff) { const v = VERSION_SETS.get(version); if (v === undefined) throw new APKError(`_availability_version_check: version set 0x${version.toString(16)} is not in the lab's table`, { kind: 'dyld-version' }); if (v > osVersion) return 0; }
      else if ((platform === LAB_DEVICE.platform || platform === 7) && version > osVersion) return 0;   // iOS, and iOS Simulator binaries asking for the iOS version
    }
    return 1;
  };
  lib.os_system_version_get_current_version = (p, c) => { const out = n(c, 0); p.memory.writeU32(out, osVersion >> 16); p.memory.writeU32(out + 4, (osVersion >> 8) & 0xff); p.memory.writeU32(out + 8, osVersion & 0xff); return 0; };   // struct os_system_version_s { unsigned major, minor, patch } (as libswiftCore declares it)
  lib.uuid_copy = (p, c) => { p.memory.copyIn(n(c, 0), p.memory.bytes(n(c, 1), 16).slice()); };
  lib.uuid_clear = (p, c) => { p.memory.fill(n(c, 0), 0, 16); };
  lib.uuid_is_null = (p, c) => p.memory.bytes(n(c, 0), 16).every(b => b === 0) ? 1 : 0;
  lib.uuid_compare = (p, c) => { const a = p.memory.bytes(n(c, 0), 16), b = p.memory.bytes(n(c, 1), 16); for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return a[i] < b[i] ? BigInt.asUintN(64, -1n) : 1; return 0; };
  // ---- the C library's time zone: UTC on the virtual device
  data.timezone = p => { const a = p.malloc(8); p.memory.write64(a, 0n); return a; };
  data.daylight = p => { const a = p.malloc(4); p.memory.writeU32(a, 0); return a; };
  // tzname: the device's zone (device.js, UTC) as tzcode names it: the standard abbreviation, and "   " (tzcode's wildabbr) for the daylight one it lacks
  data.tzname = p => { const a = p.malloc(16); p.memory.writePtr(a, p.allocString(ctx.device?.timeZone ?? 'UTC')); p.memory.writePtr(a + 8, p.allocString('   ')); return a; };
  lib.tzset = () => {};
  const tmOf = (p, t, out) => {
    const d = new Date(Number(BigInt.asIntN(64, t)) * 1000), mem = p.memory, yday = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000);
    [d.getUTCSeconds(), d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth(), d.getUTCFullYear() - 1900, d.getUTCDay(), yday, 0].forEach((v, i) => mem.writeU32(out + 4 * i, v >>> 0));
    mem.write64(out + 40, 0n); mem.writePtr(out + 48, ctx.tzNamePtr ??= p.allocString(ctx.device?.timeZone ?? 'UTC')); return out;
  };
  lib.gmtime_r = lib.localtime_r = (p, c) => tmOf(p, p.memory.read64(n(c, 0)), n(c, 1));
  lib.gmtime = lib.localtime = (p, c) => tmOf(p, p.memory.read64(n(c, 0)), ctx.tmBuf ??= p.malloc(64));
  lib.timegm = lib.mktime = (p, c) => { const at = n(c, 0), mem = p.memory, f = i => mem.int32(at + 4 * i); return BigInt.asUintN(64, BigInt(Math.floor(Date.UTC(f(5) + 1900, f(4), f(3), f(2), f(1), f(0)) / 1000))); };
  // ---- CommonCrypto SHA-1 (CC_SHA1_CTX, 96 bytes: the state is kept by the lab, keyed by the context's address)
  const sha = new Map();
  lib.CC_SHA1_Init = (p, c) => { sha.set(n(c, 0), []); return 1; };
  lib.CC_SHA1_Update = (p, c) => { const st = sha.get(n(c, 0)); if (!st) throw new APKError('CC_SHA1_Update on a context CC_SHA1_Init did not set up', { kind: 'libsystem-cc' }); const len = n(c, 2); if (len) for (const b of p.memory.bytes(n(c, 1), len)) st.push(b); return 1; };
  lib.CC_SHA1_Final = (p, c) => { p.memory.copyIn(n(c, 0), sha1(sha.get(n(c, 1)) ?? [])); sha.delete(n(c, 1)); return 1; };
  lib.CC_SHA1 = (p, c) => { const len = n(c, 1); p.memory.copyIn(n(c, 2), sha1(len ? [...p.memory.bytes(n(c, 0), len)] : [])); return c.x[2]; };
}

function sha1(bytes) {   // FIPS 180-4
  const ml = bytes.length * 8, m = [...bytes, 0x80];
  while (m.length % 64 !== 56) m.push(0);
  for (let i = 7; i >= 0; i--) m.push(Math.floor(ml / 2 ** (8 * i)) & 0xff);
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const rol = (x, k) => ((x << k) | (x >>> (32 - k))) >>> 0, w = new Array(80);
  for (let o = 0; o < m.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = ((m[o + 4 * i] << 24) | (m[o + 4 * i + 1] << 16) | (m[o + 4 * i + 2] << 8) | m[o + 4 * i + 3]) >>> 0;
    for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = [h0, h1, h2, h3, h4];
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (rol(a, 5) + (f >>> 0) + e + k + w[i]) >>> 0; e = d; d = c; c = rol(b, 30); b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20); [h0, h1, h2, h3, h4].forEach((h, i) => { out[4 * i] = h >>> 24; out[4 * i + 1] = (h >>> 16) & 255; out[4 * i + 2] = (h >>> 8) & 255; out[4 * i + 3] = h & 255; });
  return out;
}
