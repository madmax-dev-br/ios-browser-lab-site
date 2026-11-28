// Locales and wide characters of the lab's libSystem: only the C (POSIX) locale exists. Darwin's C locale has the "NONE" encoding: one byte per character,
// MB_CUR_MAX 1, byte b <-> wchar_t b for all 256 values (as FreeBSD's none.c). A locale_t is a handle the lab hands out; newlocale of any other name fails
// with ENOENT, as a device without that locale would. The *_l functions run their C-locale counterparts. Also __ulock_wait/__ulock_wake (the kernel's
// address wait that libc++'s atomic wait and os_unfair_lock use) and __chkstk_darwin.
import { APKError } from '../engine/apk-error.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';
import { BLOCKED } from '../engine/cpu.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';
import { n, s32, u32, setErrno, E } from './libc.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';

export function addLocale(lib, data, ctx) {
  let cLocale = 0; const handle = p => cLocale ||= (() => { const h = p.malloc(64); p.memory.fill(h, 0, 64); return h; })();
  lib.newlocale = (p, c) => { const name = n(c, 1) ? p.readString(n(c, 1)) : 'C'; if (name === '' || name === 'C' || name === 'POSIX' || name === 'C.UTF-8' && false) return handle(p); setErrno(p, E.NOENT); return 0; };
  lib.duplocale = p => handle(p); lib.freelocale = () => 0; lib.uselocale = p => BigInt.asUintN(64, -1n);   // LC_GLOBAL_LOCALE
  lib.querylocale = (p) => { ctx.cName ??= p.allocString('C'); return ctx.cName; };
  lib.localeconv = lib.localeconv_l = p => {
    if (ctx.lconv) return ctx.lconv;
    const l = p.malloc(96), mem = p.memory, dot = p.allocString('.'), empty = p.allocString(''); mem.fill(l, 0, 96);
    mem.writePtr(l, dot); for (let i = 1; i < 10; i++) mem.writePtr(l + 8 * i, empty); for (let i = 80; i < 96; i++) mem.setByte(l + i, 127);   // CHAR_MAX for the numeric fields
    return (ctx.lconv = l);
  };
  // multibyte <-> wide in the NONE encoding
  const mbtowc = (p, pwc, s, len) => { if (!s) return 0; if (!len) return BigInt.asUintN(64, -2n); const b = p.memory.byte(s); if (pwc) p.memory.writeU32(pwc, b); return b ? 1 : 0; };
  lib.mbtowc = lib.mbtowc_l = (p, c) => mbtowc(p, n(c, 0), n(c, 1), n(c, 2));
  lib.mbrtowc = lib.mbrtowc_l = (p, c) => mbtowc(p, n(c, 0), n(c, 1), n(c, 2));
  lib.mbrlen = lib.mbrlen_l = (p, c) => mbtowc(p, 0, n(c, 0), n(c, 1));
  lib.mblen = (p, c) => mbtowc(p, 0, n(c, 0), n(c, 1));
  const wcrtomb = (p, s, wc) => { if (!s) return 1; if (wc > 255) { setErrno(p, 92); return BigInt.asUintN(64, -1n); } p.memory.setByte(s, wc); return 1; };   // EILSEQ 92
  lib.wcrtomb = lib.wcrtomb_l = lib.wctomb = (p, c) => wcrtomb(p, n(c, 0), u32(c, 1));
  lib.btowc = lib.btowc_l = (p, c) => { const b = s32(c, 0); return b < 0 || b > 255 ? BigInt.asUintN(64, -1n) : b; };   // WEOF for EOF
  lib.wctob = lib.wctob_l = (p, c) => { const w = u32(c, 0); return w > 255 ? BigInt.asUintN(64, -1n) : w; };
  lib.___mb_cur_max_l = lib.___mb_cur_max = () => 1;
  const mbsToWcs = (p, dst, srcPtr, nms, len) => {   // mbsnrtowcs: converts from *src, at most nms bytes and len wide chars
    const mem = p.memory; let src = mem.readPtr(srcPtr), out = 0;
    while (out < len && nms-- > 0) { const b = mem.byte(src); if (dst) mem.writeU32(dst + 4 * out, b); if (!b) { if (dst) mem.writePtr(srcPtr, 0); return out; } src++; out++; }
    if (dst) mem.writePtr(srcPtr, src); return out;
  };
  lib.mbsnrtowcs = lib.mbsnrtowcs_l = (p, c) => mbsToWcs(p, n(c, 0), n(c, 1), n(c, 2), n(c, 0) ? n(c, 3) : Infinity);
  lib.mbsrtowcs = lib.mbsrtowcs_l = (p, c) => mbsToWcs(p, n(c, 0), n(c, 1), Infinity, n(c, 0) ? n(c, 2) : Infinity);
  lib.mbstowcs = (p, c) => { const tmp = p.malloc(8); p.memory.writePtr(tmp, n(c, 1)); const r = mbsToWcs(p, n(c, 0), tmp, Infinity, n(c, 0) ? n(c, 2) : Infinity); p.free(tmp); return r; };
  const wcsToMbs = (p, dst, srcPtr, nwc, len) => {
    const mem = p.memory; let src = mem.readPtr(srcPtr), out = 0;
    while (out < len && nwc-- > 0) { const w = mem.readU32(src); if (w > 255) { setErrno(p, 92); return BigInt.asUintN(64, -1n); } if (dst) mem.setByte(dst + out, w); if (!w) { if (dst) mem.writePtr(srcPtr, 0); return out; } src += 4; out++; }
    if (dst) mem.writePtr(srcPtr, src); return out;
  };
  lib.wcsnrtombs = lib.wcsnrtombs_l = (p, c) => wcsToMbs(p, n(c, 0), n(c, 1), n(c, 2), n(c, 0) ? n(c, 3) : Infinity);
  lib.wcsrtombs = lib.wcsrtombs_l = (p, c) => wcsToMbs(p, n(c, 0), n(c, 1), Infinity, n(c, 0) ? n(c, 2) : Infinity);
  lib.mbsinit = () => 1;
  lib.wmemchr = (p, c) => { const s = n(c, 0), w = u32(c, 1), len = n(c, 2); for (let i = 0; i < len; i++) if (p.memory.readU32(s + 4 * i) === w) return s + 4 * i; return 0; };
  lib.wmemcmp = (p, c) => { const a = n(c, 0), b = n(c, 1), len = n(c, 2); for (let i = 0; i < len; i++) { const x = p.memory.int32(a + 4 * i), y = p.memory.int32(b + 4 * i); if (x !== y) return x < y ? BigInt.asUintN(64, -1n) : 1; } return 0; };
  lib.wmemcpy = lib.wmemmove = (p, c) => { const len = 4 * n(c, 2); if (len) p.memory.copyIn(n(c, 0), p.memory.bytes(n(c, 1), len).slice()); return c.x[0]; };
  lib.wmemset = (p, c) => { for (let i = 0; i < n(c, 2); i++) p.memory.writeU32(n(c, 0) + 4 * i, u32(c, 1)); return c.x[0]; };
  // the _l variants of the C library: the C locale's behavior
  const alias = (to, from) => { if (lib[from]) lib[to] = lib[from]; };
  for (const name of ['strtol', 'strtoll', 'strtoul', 'strtoull', 'strtod', 'strtof', 'strtold', 'strcoll', 'strxfrm', 'tolower', 'toupper', 'isalpha', 'isdigit', 'isalnum', 'isspace', 'isupper', 'islower', 'ispunct', 'isxdigit', 'isprint', 'isgraph', 'iscntrl', 'isblank']) alias(`${name}_l`, name);
  lib.__tolower_l = lib.___tolower_l = lib.__tolower; lib.__toupper_l = lib.___toupper_l = lib.__toupper;
  lib.strcoll = lib.strcoll_l = lib.wcscoll_l = (p, c) => lib.strcmp(p, c);   // the C locale collates by byte value
  lib.wcscoll = lib.wcscoll_l = (p, c) => { let a = n(c, 0), b = n(c, 1); for (;; a += 4, b += 4) { const x = p.memory.int32(a), y = p.memory.int32(b); if (x !== y) return x < y ? BigInt.asUintN(64, -1n) : 1; if (!x) return 0; } };
  lib.strxfrm = lib.strxfrm_l = (p, c) => { const s = p.memory.cString(n(c, 1)).slice(), len = n(c, 2); if (len) { const k = Math.min(s.length, len - 1); p.memory.copyIn(n(c, 0), s.subarray(0, k)); p.memory.setByte(n(c, 0) + k, 0); } return s.length; };
  lib.wcsxfrm = lib.wcsxfrm_l = (p, c) => { const src = n(c, 1), dst = n(c, 0), len = n(c, 2); let k = 0; while (p.memory.readU32(src + 4 * k)) k++; if (len) { const m = Math.min(k, len - 1); for (let i = 0; i < m; i++) p.memory.writeU32(dst + 4 * i, p.memory.readU32(src + 4 * i)); p.memory.writeU32(dst + 4 * m, 0); } return k; };
  // the printf family with a locale: drop the locale argument and run the C-locale function with the registers shifted (snprintf_l(buf, n, loc, fmt, ...))
  const dropArg = (fn, index) => (p, c) => { for (let i = index; i < 7; i++) c.x[i] = c.x[i + 1]; return lib[fn](p, c); };
  lib.snprintf_l = dropArg('snprintf', 2); lib.asprintf_l = dropArg('asprintf', 1); lib.sprintf_l = dropArg('sprintf', 1); lib.vsnprintf_l = dropArg('vsnprintf', 2); lib.vasprintf_l = dropArg('vasprintf', 1); lib.printf_l = dropArg('printf', 0); lib.fprintf_l = dropArg('fprintf', 1);
  // the kernel's ulock (address wait): UL_COMPARE_AND_WAIT (1), UL_UNFAIR_LOCK (2), UL_COMPARE_AND_WAIT64 (5); ULF_NO_ERRNO 0x01000000
  lib.__ulock_wait = lib.__ulock_wait2 = (p, c) => {
    const op = u32(c, 0), kind = op & 0xff, addr = n(c, 1), value = c.x[2], wide = kind === 5 || kind === 6, mem = p.memory;
    const read = () => wide ? mem.read64(addr) : BigInt(mem.readU32(addr));
    const want = wide ? value : value & 0xffffffffn; if (read() !== want) return 0;
    const us = Number(c.x[3]), t = p.threads.current, deadline = us ? (t.ulockDeadline ??= p.now() + us / 1000) : Infinity;
    const got = p.threads.wait(c, () => read() !== want || p.now() >= deadline, { what: () => `__ulock_wait on ${p.describe(addr)}`, deadline });
    if (got === BLOCKED) return BLOCKED; t.ulockDeadline = undefined;
    if (read() === want) return op & 0x01000000 ? BigInt.asUintN(64, -60n) : setErrno(p, E.TIMEDOUT);
    return 0;
  };
  lib.__ulock_wake = (p, c) => { p.threads.wake(); return 0; };
  lib.__chkstk_darwin = () => {};   // a stack probe: the green threads' stacks are mapped in full, so touching them is unneeded; preserves every register
}
