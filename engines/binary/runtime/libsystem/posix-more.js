// More of libSystem, each one exact for the arguments it accepts (tests/src/posix-more.c against macOS; NEEDED-FROM-LIBSYSTEM.md lists what is still missing):
// fcntl (descriptor flags, status flags, duplication, POSIX record locks in a process that is alone, Darwin's sync and path commands), getline / getdelim,
// strncasecmp_l / strcasecmp_l, readdir_r, remquo / remquof, statvfs / fstatvfs, uname, dispatch_apply and MB_CUR_MAX.
import { APKError } from '../engine/apk-error.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';
import { varargs } from './format.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';
import { n, s32, u32, setErrno, E } from './libc.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';

const F = { DUPFD: 0, GETFD: 1, SETFD: 2, GETFL: 3, SETFL: 4, GETOWN: 5, SETOWN: 6, GETLK: 7, SETLK: 8, SETLKW: 9, FLUSH_DATA: 40, CHKCLEAN: 41, PREALLOCATE: 42, SETSIZE: 43,
  RDADVISE: 44, RDAHEAD: 45, NOCACHE: 48, GETPATH: 50, FULLFSYNC: 51, DUPFD_CLOEXEC: 67, BARRIERFSYNC: 85 };
const O_NONBLOCK = 0x4, O_APPEND = 0x8, O_ACCMODE = 3, F_UNLCK = 2, FD_CLOEXEC = 1, MAXPATHLEN = 1024;

export function addPosixMore(lib, data, ctx) {
  const cloexec = new Map();   // descriptor -> the open file it was marked close-on-exec for
  // ---- fcntl(fd, cmd, ...): the third argument is variadic, so it is in the first stack slot (Apple arm64)
  lib.fcntl = (p, c) => {
    const fd = s32(c, 0), cmd = s32(c, 1), d = ctx.fds.get(fd), arg = () => varargs(c).int();
    if (!d) return setErrno(p, E.BADF);
    switch (cmd) {
      // FD_CLOEXEC belongs to the descriptor, not to the open file a dup shares: kept per descriptor number with the description it was set on (an exec never happens)
      case F.GETFD: return cloexec.get(fd) === d ? FD_CLOEXEC : 0;
      case F.SETFD: if (Number(arg() & 0xffffffffn) & FD_CLOEXEC) cloexec.set(fd, d); else cloexec.delete(fd); return 0;
      case F.GETFL: return ((d.accmode ?? (d.writable ? 2 : 0)) & O_ACCMODE) | (d.append ? O_APPEND : 0) | (d.nonblock ? O_NONBLOCK : 0);
      case F.SETFL: { const v = Number(arg() & 0xffffffffn); d.nonblock = (v & O_NONBLOCK) !== 0; if (d.kind === 'file') d.append = (v & O_APPEND) !== 0; return 0; }   // only O_NONBLOCK and O_APPEND change (as XNU: O_ASYNC needs a socket)
      case F.DUPFD: case F.DUPFD_CLOEXEC: {
        let to = Number(BigInt.asIntN(32, arg())); if (to < 0) return setErrno(p, E.INVAL);
        while (ctx.fds.has(to)) to++;
        ctx.fds.set(to, d); d.shared = (d.shared ?? 1) + 1;   // the new descriptor shares the open file description (offset, status flags), as dup does
        if (cmd === F.DUPFD_CLOEXEC) cloexec.set(to, d); else cloexec.delete(to);
        return to;
      }
      case F.GETLK: {   // one process: no other process can hold a conflicting lock, and a process's own locks never conflict with each other
        const at = Number(arg()); if (d.kind !== 'file') return setErrno(p, E.BADF); p.memory.setUint16(at + 20, F_UNLCK); return 0;   // struct flock { off_t start, len; pid_t pid; short type, whence }
      }
      case F.SETLK: case F.SETLKW: {   // granted: nothing else can hold the range; as XNU, a read lock needs a descriptor open for reading, a write lock one open for writing
        const at = Number(arg()); if (d.kind !== 'file') return setErrno(p, E.BADF); const type = p.memory.readU32(at + 20) & 0xffff, acc = (d.accmode ?? (d.writable ? 2 : 0)) & O_ACCMODE;
        if (type === 1 && acc === 1) return setErrno(p, E.BADF); if (type === 3 && acc === 0) return setErrno(p, E.BADF); if (type < 1 || type > 3) return setErrno(p, E.INVAL); return 0;
      }
      case F.FULLFSYNC: case F.BARRIERFSYNC: case F.FLUSH_DATA: return d.kind === 'file' ? 0 : setErrno(p, E.INVAL);   // the files are in memory: nothing to flush
      case F.NOCACHE: case F.RDAHEAD: arg(); return 0;   // caching hints
      case F.GETPATH: {
        const at = Number(arg()); if (!d.path) return setErrno(p, E.BADF);
        const bytes = new TextEncoder().encode(d.path); if (bytes.length >= MAXPATHLEN) return setErrno(p, 63);
        p.memory.copyIn(at, bytes); p.memory.setByte(at + bytes.length, 0); return 0;
      }
      default:
        throw new APKError(`fcntl(${fd}, ${cmd}): this command is not provided by the lab's libSystem (called from ${p.describe(Number(c.x[30]) - 4)})`, { kind: 'libsystem-fcntl', command: cmd });
    }
  };

  // ---- getline / getdelim: *lineptr grows with realloc (malloc'd by the caller or NULL), *n its capacity; -1 at end of file with nothing read
  const getdelim = (p, linePtr, capPtr, delim, f) => {
    const mem = p.memory, bytes = [];
    for (;;) { const ch = ctx.getcOf(p, f); if (ch < 0) break; bytes.push(ch); if (ch === delim) break; }
    if (!bytes.length) return BigInt.asUintN(64, -1n);
    let buf = mem.readPtr(linePtr), cap = mem.readPtr(capPtr);
    if (!buf || cap < bytes.length + 1) { cap = Math.max(bytes.length + 1, cap * 2, 128); { const at = p.malloc(cap); if (buf) { p.memory.copyIn(at, p.memory.bytes(buf, Math.min(p.usableSize(buf), cap)).slice()); p.free(buf); } buf = at; } mem.writePtr(linePtr, buf); mem.writePtr(capPtr, cap); }
    mem.copyIn(buf, Uint8Array.from(bytes)); mem.setByte(buf + bytes.length, 0); return bytes.length;
  };
  lib.getline = (p, c) => getdelim(p, n(c, 0), n(c, 1), 10, n(c, 2));
  lib.getdelim = (p, c) => getdelim(p, n(c, 0), n(c, 1), u32(c, 2) & 0xff, n(c, 3));

  // ---- the _l variants: the lab has one locale (C, UTF-8 file names), so the locale argument changes nothing
  lib.strncasecmp_l = (p, c) => lib.strncasecmp(p, c);
  lib.strcasecmp_l = (p, c) => lib.strcasecmp(p, c);

  // ---- readdir_r(dir, entry, result): readdir's entry copied into the caller's buffer; *result NULL at the end
  lib.readdir_r = lib['readdir_r$INODE64'] = (p, c) => {
    const entry = n(c, 1), result = n(c, 2), e = lib.readdir(p, c);
    if (!e) { p.memory.writePtr(result, 0); return 0; }
    const len = p.memory.readU32(e + 16) & 0xffff; p.memory.copyIn(entry, p.memory.bytes(e, len).slice()); p.memory.writePtr(result, entry); return 0;
  };

  // ---- remquo / remquof: the IEEE remainder, and in *quo the low bits of the rounded integral quotient with the quotient's sign (Apple's libm keeps 7 bits
  //      for remquo and 31 for remquof: measured on macOS, tests/src/posix-more.c)
  const view = new DataView(new ArrayBuffer(8));
  const parts = x => { view.setFloat64(0, Math.abs(x)); const b = view.getBigUint64(0), e = Number(b >> 52n), m = b & ((1n << 52n) - 1n); return e === 0 ? { m, e: -1074 } : { m: m | (1n << 52n), e: e - 1075 }; };   // |x| = m * 2^e
  const remquo = (x, y, bits) => {
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || y === 0) return { r: NaN, q: 0 };
    if (!Number.isFinite(y)) return { r: x, q: 0 };
    // exact: the quotient's integral part Q of |x| / |y| and the remainder, then Q rounded to nearest (ties to even), all in integers at a common scale
    const a = parts(x), b = parts(y), e = Math.min(a.e, b.e), X = a.m << BigInt(a.e - e), Y = b.m << BigInt(b.e - e);
    let Q = X / Y, R = X - Q * Y;
    if (2n * R > Y || (2n * R === Y && (Q & 1n))) { Q += 1n; R -= Y; }
    const r = Number(R) * 2 ** e, k = Number(Q & ((1n << BigInt(bits)) - 1n)), sx = x < 0 || Object.is(x, -0), negQ = sx !== (y < 0 || Object.is(y, -0)), out = sx ? -r : r;   // quo: the quotient's low bits (Apple's libm: 7 for remquo, 31 for remquof, measured), with its sign
    return { r: out === 0 ? (sx ? -0 : 0) : out, q: negQ ? -k : k };
  };
  lib.remquo = (p, c) => { const { r, q } = remquo(c.getD(0), c.getD(1), 7); p.memory.writeU32(n(c, 0), q >>> 0); return { double: r }; };
  lib.remquof = (p, c) => { const { r, q } = remquo(c.getS(0), c.getS(1), 31); p.memory.writeU32(n(c, 0), q >>> 0); return { float: Math.fround(r) }; };

  // ---- statvfs / fstatvfs: the same data volume statfs reports (device.js), in struct statvfs (Darwin: 32-bit block counts)
  const writeStatvfs = (p, at) => {
    const d = ctx.device ?? {}, bs = d.diskBlockSize ?? 4096, total = (d.diskBytes ?? 64n * 1024n ** 3n) / BigInt(bs), free = (d.diskFreeBytes ?? 32n * 1024n ** 3n) / BigInt(bs), mem = p.memory;
    const u32max = 0xffffffffn, clip = v => Number(v > u32max ? u32max : v);
    // f_bsize, f_frsize (unsigned long), f_blocks, f_bfree, f_bavail, f_files, f_ffree, f_favail (fsblkcnt_t/fsfilcnt_t: unsigned int), f_fsid, f_flag, f_namemax (unsigned long)
    mem.fill(at, 0, 64); mem.write64(at, BigInt(bs)); mem.write64(at + 8, BigInt(bs));
    mem.writeU32(at + 16, clip(total)); mem.writeU32(at + 20, clip(free)); mem.writeU32(at + 24, clip(free));
    mem.writeU32(at + 28, clip(total)); mem.writeU32(at + 32, clip(free)); mem.writeU32(at + 36, clip(free));
    mem.write64(at + 40, 0x1000004n); mem.write64(at + 48, 0n); mem.write64(at + 56, 255n);
  };
  lib.statvfs = (p, c) => { const path = ctx.absPath ? ctx.absPath(p.readString(n(c, 0))) : p.readString(n(c, 0)); if (!(ctx.fsExists ? ctx.fsExists(path) : ctx.vfs(path))) return setErrno(p, E.NOENT); writeStatvfs(p, n(c, 1)); return 0; };
  lib.fstatvfs = (p, c) => { if (!ctx.fds.has(s32(c, 0))) return setErrno(p, E.BADF); writeStatvfs(p, n(c, 1)); return 0; };

  // ---- uname: the device identity (device.js), as sysctl kern.ostype / hostname / osrelease / version and hw.machine answer; struct utsname has 5 x 256 bytes
  lib.uname = (p, c) => {
    const d = ctx.device ?? {}, at = n(c, 0), mem = p.memory; mem.fill(at, 0, 5 * 256);
    ['Darwin', d.hostname ?? 'localhost', d.kernelRelease ?? '', d.kernelVersion ?? '', d.machine ?? 'iPhone'].forEach((s, i) => { const b = new TextEncoder().encode(s).subarray(0, 255); mem.copyIn(at + 256 * i, b); });
    return 0;
  };

  // ---- dispatch_apply(iterations, queue, block): the iterations in order on the caller (a valid schedule of a concurrent apply, as dispatch_apply_f does here)
  lib.dispatch_apply = (p, c) => { const count = n(c, 0), block = n(c, 2), fn = p.memory.readPtr(block + 16); for (let i = 0; i < count; i++) p.call(fn, [block, i]); };

  // ---- backtrace_symbols / backtrace_symbols_fd: Libc's format "%-4d%-35s 0x%016lx %s + %lu" (frame, image file name, address, the symbol dladdr names
  //      without its leading underscore, the offset from it); outside every image "???" and "0x0" with the address as offset, as dladdr answers there
  const describeFrame = (p, i, addr) => {
    const img = p.dyld?.imageAt(addr), sym = img ? p.dyld.symbolAt(img, addr) : null;
    const image = img ? img.path.slice(img.path.lastIndexOf('/') + 1) : '???';
    const [symbol, off] = sym ? [sym.name.startsWith('_') ? sym.name.slice(1) : sym.name, addr - sym.address] : img ? [image, addr - img.base] : ['0x0', addr];
    return `${String(i).padEnd(4)}${image.padEnd(35)} 0x${addr.toString(16).padStart(16, '0')} ${symbol} + ${off}`;
  };
  lib.backtrace_symbols = (p, c) => {
    const arr = n(c, 0), size = s32(c, 1), mem = p.memory; if (size <= 0) return 0;
    const lines = []; for (let i = 0; i < size; i++) lines.push(new TextEncoder().encode(describeFrame(p, i, mem.readPtr(arr + 8 * i)) + '\0'));
    const block = p.malloc(8 * size + lines.reduce((a, l) => a + l.length, 0)); let at = block + 8 * size;   // one allocation: the pointers, then the strings (the caller frees it once)
    lines.forEach((l, i) => { mem.writePtr(block + 8 * i, at); mem.copyIn(at, l); at += l.length; });
    return block;
  };
  lib.backtrace_symbols_fd = (p, c) => { const arr = n(c, 0), size = s32(c, 1), fd = s32(c, 2); for (let i = 0; i < size; i++) { const b = new TextEncoder().encode(describeFrame(p, i, p.memory.readPtr(arr + 8 * i)) + '\n'); const at = p.malloc(b.length); p.memory.copyIn(at, b); c.x[0] = BigInt(fd); c.x[1] = BigInt(at); c.x[2] = BigInt(b.length); lib.write(p, c); p.free(at); } };

  // ---- basename / dirname (libgen, as Darwin's libc: FreeBSD's basename_r / dirname_r into a buffer of MAXPATHLEN; the plain forms use one buffer of
  //      the process, so a second call overwrites the first result, as on a device), and the _r forms into the caller's buffer
  const baseOf = s => { if (!s.length) return '.'; let e = s.length - 1; while (e > 0 && s[e] === 47) e--; if (e === 0 && s[0] === 47) return '/'; let b = e; while (b > 0 && s[b - 1] !== 47) b--; return s.subarray(b, e + 1); };
  const dirOf = s => { if (!s.length) return '.'; let e = s.length - 1; while (e > 0 && s[e] === 47) e--; while (e > 0 && s[e] !== 47) e--; if (e === 0) return s[0] === 47 ? '/' : '.'; do e--; while (e > 0 && s[e] === 47); return s.subarray(0, e + 1); };
  const libgen = (p, fn, at, buf) => {
    const r = fn(at ? p.memory.cString(at).slice() : new Uint8Array(0)), bytes = typeof r === 'string' ? new TextEncoder().encode(r) : r;
    if (bytes.length >= MAXPATHLEN) { setErrno(p, 63); return 0; }
    p.memory.copyIn(buf, bytes); p.memory.setByte(buf + bytes.length, 0); return buf;
  };
  const libgenBuffer = (p, key) => ctx[key] ??= p.malloc(MAXPATHLEN);
  lib.basename = (p, c) => libgen(p, baseOf, n(c, 0), libgenBuffer(p, 'basenameBuffer'));
  lib.dirname = (p, c) => libgen(p, dirOf, n(c, 0), libgenBuffer(p, 'dirnameBuffer'));
  lib.basename_r = (p, c) => libgen(p, baseOf, n(c, 0), n(c, 1));
  lib.dirname_r = (p, c) => libgen(p, dirOf, n(c, 0), n(c, 1));

  // ---- MB_CUR_MAX: __mb_cur_max is the current locale's maximum character length; the lab's C library runs in the C locale (setlocale accepts only "C"), where it is 1
  data.__mb_cur_max = p => { const a = p.malloc(8); p.memory.write64(a, 0n); p.memory.writeU32(a, 1); return a; };
}
