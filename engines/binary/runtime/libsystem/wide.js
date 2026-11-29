// Wide-character functions of the lab's libSystem in the C locale (libsystem/locale.js: the NONE encoding, one byte per character, wchar_t b <-> byte b for
// 0..0xff, EILSEQ above): the wcsto* conversions (the narrow functions run on the same characters, so they parse exactly as strtol / strtod do: a wide
// character above 0xff is no digit, sign or space and ends the number), swprintf / vswprintf (Apple's: the wide format is converted to bytes, formatted by
// printf, converted back; EILSEQ for a character the encoding lacks, EOVERFLOW when the result does not fit), the stream functions (fputwc, getwc, ungetwc),
// wcstombs, and sscanf_l. Checked against macOS by tests/src/wide.c.
import { n, s32, u32, setErrno } from './libc.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { formatC, slots, varargs, latinToBytes, EncodingError } from './format.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { fpHostCall, hasFloatConversion } from './fp-host.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';

const EILSEQ = 92, EOVERFLOW = 84, WEOF = 0xffffffffn;

export function addWide(lib, data, ctx) {
  const wideAt = (mem, ptr) => { const out = []; for (let a = ptr; ; a += 4) { const w = mem.readU32(a); if (!w) break; out.push(w); } return out; };
  // the wide string as bytes for a narrow parser: each character above 0xff becomes 0xff, which no narrow conversion accepts (and NUL stays NUL)
  const narrowCopy = (p, ptr) => { const w = wideAt(p.memory, ptr), b = new Uint8Array(w.length + 1); w.forEach((cp, i) => { b[i] = cp > 0xff ? 0xff : cp; }); const a = p.malloc(b.length); p.memory.copyIn(a, b); return a; };
  const viaNarrow = name => (p, c) => {
    const src = n(c, 0), endp = n(c, 1), tmp = narrowCopy(p, src), slot = endp ? p.malloc(8) : 0;
    const r = lib[name](p, { x: [BigInt(tmp), BigInt(slot), c.x[2], c.x[3]], getD: c.getD?.bind(c), setD: c.setD?.bind(c) });
    if (endp) p.memory.writePtr(endp, src + 4 * (p.memory.readPtr(slot) - tmp));
    p.free(tmp); if (slot) p.free(slot); return r; };
  // one difference from the narrow functions, Apple's wcstol family (FreeBSD's older wcstol.c): with base 0 or 16 a "0x" is taken as the prefix even when no
  // hex digit follows, so "0x" alone converts nothing (0, the end at the start, EINVAL) where strtol converts the "0"
  const isHex = w => (w >= 48 && w <= 57) || ((w | 32) >= 97 && (w | 32) <= 102);
  const bareHexPrefix = (p, ptr, base) => { if (base !== 0 && base !== 16) return false; const w = wideAt(p.memory, ptr); let i = 0; while (w[i] === 32 || (w[i] >= 9 && w[i] <= 13)) i++; if (w[i] === 43 || w[i] === 45) i++; return w[i] === 48 && (w[i + 1] | 32) === 120 && !isHex(w[i + 2] ?? 0); };
  for (const [wide, narrow] of [['wcstol', 'strtol'], ['wcstoll', 'strtoll'], ['wcstoul', 'strtoul'], ['wcstoull', 'strtoull'], ['wcstoimax', 'strtoll'], ['wcstoumax', 'strtoull'], ['wcstod', 'strtod'], ['wcstof', 'strtof'], ['wcstold', 'strtold']]) {
    const convert = viaNarrow(narrow), integer = !['wcstod', 'wcstof', 'wcstold'].includes(wide);
    lib[wide] = integer ? (p, c) => { if (bareHexPrefix(p, n(c, 0), s32(c, 2))) { if (n(c, 1)) p.memory.writePtr(n(c, 1), n(c, 0)); setErrno(p, 22); return 0; } return convert(p, c); } : convert;
    lib[`${wide}_l`] = lib[wide];   // (…, locale): the C locale
  }
  // ---- swprintf
  const wideFormat = (p, ws, size, fmtPtr, args) => {
    // Apple's: the wide format converted to the locale's bytes, formatted, and the result converted back (EILSEQ where either has no encoding)
    const fw = wideAt(p.memory, fmtPtr), enc = fw.map(w => ctx.mbEncode(p, w)); if (enc.some(b => !b)) return setErrno(p, EILSEQ);
    if (p.memory.fpPrecise === true && hasFloatConversion(String.fromCharCode(...fw.map(w => (w > 0xffff ? 0x3f : w))))) fpHostCall(p.activeCpu, 'swprintf');
    const mem = p.memory, fmtBytes = Uint8Array.from(enc.flat()), utf8 = ctx.ctypeUtf8(p);
    let text; try { text = formatC(fmtBytes, args, { wide: utf8 ? 'utf8' : 'c', readString: (ptr, max) => { const all = mem.cString(ptr); return max !== undefined && max < all.length ? all.subarray(0, max) : all; }, readWide: (ptr, max) => { const out = []; for (let a = ptr; out.length < (max ?? Infinity); a += 4) { const cp = mem.readU32(a); if (!cp) break; out.push(cp); } return out; }, storeCount: (at, count, sz) => mem.write(at, BigInt(count), sz) }); }
    catch (error) { if (!(error instanceof EncodingError)) throw error; return setErrno(p, EILSEQ); }
    const bytes = ctx.mbDecodeAll(p, latinToBytes(text)); if (!bytes) return setErrno(p, EILSEQ);
    if (bytes.length >= size) { if (size > 0) mem.writeU32(ws, 0); return setErrno(p, EOVERFLOW); }   // the result and its NUL must fit
    bytes.forEach((b, i) => mem.writeU32(ws + 4 * i, b)); mem.writeU32(ws + 4 * bytes.length, 0); return bytes.length;
  };
  lib.swprintf = (p, c) => wideFormat(p, n(c, 0), n(c, 1), n(c, 2), varargs(c));
  lib.vswprintf = (p, c) => wideFormat(p, n(c, 0), n(c, 1), n(c, 2), slots(p.memory, c.x[3]));
  lib.swprintf_l = (p, c) => wideFormat(p, n(c, 0), n(c, 1), n(c, 3), varargs(c));
  lib.vswprintf_l = (p, c) => wideFormat(p, n(c, 0), n(c, 1), n(c, 3), slots(p.memory, c.x[4]));
  // ---- streams: a wide character is its one byte
  const fileFlags = (p, f) => ctx.fileState?.(p, f);
  lib.fputwc = lib.putwc = lib.fputwc_l = lib.putwc_l = (p, c) => {
    const w = u32(c, 0), b = ctx.mbEncode(p, w); if (!b) { setErrno(p, EILSEQ); const s = fileFlags(p, n(c, 1)); if (s) s.error = true; return WEOF; }
    for (const x of b) if (Number(BigInt.asIntN(64, BigInt(lib.fputc(p, { x: [BigInt(x), c.x[1]] })))) < 0) return WEOF;
    return w; };
  lib.putwchar = (p, c) => lib.fputwc(p, { x: [c.x[0], BigInt(ctx.stdFiles(p)[1])] });
  // fgetwc: one character in the locale's encoding (UTF-8: its bytes read one at a time; a bad sequence is EILSEQ with the stream's error set)
  lib.fgetwc = lib.getwc = lib.fgetwc_l = lib.getwc_l = (p, c) => {
    const get = () => Number(BigInt.asIntN(64, BigInt(lib.fgetc(p, { x: [c.x[0]] })))), b0 = get(); if (b0 < 0) return WEOF;
    if (!ctx.ctypeUtf8(p) || b0 < 0x80) return b0;
    const k = b0 >= 0xc2 && b0 <= 0xdf ? 2 : b0 >= 0xe0 && b0 <= 0xef ? 3 : b0 >= 0xf0 && b0 <= 0xf4 ? 4 : 0, bytes = [b0];
    for (let i = 1; i < k; i++) { const b = get(); if (b < 0) break; bytes.push(b); }
    const w = k ? ctx.mbDecodeAll(p, bytes) : null; if (!w || w.length !== 1) { setErrno(p, EILSEQ); const s = fileFlags(p, n(c, 0)); if (s) s.error = true; return WEOF; }
    return w[0];
  };
  lib.getwchar = p => lib.fgetwc(p, { x: [BigInt(ctx.stdFiles(p)[0])] });
  lib.ungetwc = lib.ungetwc_l = (p, c) => { const w = u32(c, 0), b = w === 0xffffffff ? null : ctx.mbEncode(p, w); if (!b) return WEOF; for (const x of b.slice().reverse()) if (Number(BigInt.asIntN(64, BigInt(lib.ungetc(p, { x: [BigInt(x), c.x[1]] })))) < 0) return WEOF; return w; };
  // wcstombs: libsystem/locale.js (both encodings)

  // ---- sscanf_l (str, locale, format, ...): the C locale's sscanf (the variadic arguments are on the stack, so only the registers shift)
  const dropArg = (fn, index) => (p, c) => { for (let i = index; i < 7; i++) c.x[i] = c.x[i + 1]; return lib[fn](p, c); };
  lib.sscanf_l = dropArg('sscanf', 1); lib.vsscanf_l = dropArg('vsscanf', 1); lib.fscanf_l = dropArg('fscanf', 1); lib.scanf_l = dropArg('scanf', 0);
}
