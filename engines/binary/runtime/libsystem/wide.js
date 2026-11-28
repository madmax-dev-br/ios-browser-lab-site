// Wide-character functions of the lab's libSystem in the C locale (libsystem/locale.js: the NONE encoding, one byte per character, wchar_t b <-> byte b for
// 0..0xff, EILSEQ above): the wcsto* conversions (the narrow functions run on the same characters, so they parse exactly as strtol / strtod do: a wide
// character above 0xff is no digit, sign or space and ends the number), swprintf / vswprintf (Apple's: the wide format is converted to bytes, formatted by
// printf, converted back; EILSEQ for a character the encoding lacks, EOVERFLOW when the result does not fit), the stream functions (fputwc, getwc, ungetwc),
// wcstombs, and sscanf_l. Checked against macOS by tests/src/wide.c.
import { n, s32, u32, setErrno } from './libc.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';
import { formatC, slots, varargs, latinToBytes, EncodingError } from './format.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';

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
    const fw = wideAt(p.memory, fmtPtr); if (fw.some(w => w > 0xff)) return setErrno(p, EILSEQ);
    const mem = p.memory, fmtBytes = Uint8Array.from(fw);
    let text; try { text = formatC(fmtBytes, args, { readString: (ptr, max) => { const all = mem.cString(ptr); return max !== undefined && max < all.length ? all.subarray(0, max) : all; }, readWide: (ptr, max) => { const out = []; for (let a = ptr; out.length < (max ?? Infinity); a += 4) { const cp = mem.readU32(a); if (!cp) break; out.push(cp); } return out; }, storeCount: (at, count, sz) => mem.write(at, BigInt(count), sz) }); }
    catch (error) { if (!(error instanceof EncodingError)) throw error; return setErrno(p, EILSEQ); }
    const bytes = latinToBytes(text);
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
    const w = u32(c, 0); if (w > 0xff) { setErrno(p, EILSEQ); const s = fileFlags(p, n(c, 1)); if (s) s.error = true; return WEOF; }
    return lib.fputc(p, { x: [BigInt(w), c.x[1]] }) === -1 ? WEOF : w; };
  lib.putwchar = (p, c) => lib.fputwc(p, { x: [c.x[0], BigInt(ctx.stdFiles(p)[1])] });
  lib.fgetwc = lib.getwc = lib.fgetwc_l = lib.getwc_l = (p, c) => { const r = Number(BigInt.asIntN(64, BigInt(lib.fgetc(p, { x: [c.x[0]] })))); return r < 0 ? WEOF : r; };
  lib.getwchar = p => lib.fgetwc(p, { x: [BigInt(ctx.stdFiles(p)[0])] });
  lib.ungetwc = lib.ungetwc_l = (p, c) => { const w = u32(c, 0); if (w === 0xffffffff || w > 0xff) return WEOF; const r = Number(BigInt.asIntN(64, BigInt(lib.ungetc(p, { x: [BigInt(w), c.x[1]] })))); return r < 0 ? WEOF : w; };
  // ---- wcstombs (dst, src, n): the bytes written (or needed, with dst NULL), -1 with EILSEQ for a character the encoding lacks
  lib.wcstombs = lib.wcstombs_l = (p, c) => {
    const dst = n(c, 0), w = wideAt(p.memory, n(c, 1)), max = dst ? n(c, 2) : Infinity;
    let k = 0; for (; k < w.length && k < max; k++) { if (w[k] > 0xff) return setErrno(p, EILSEQ); if (dst) p.memory.setByte(dst + k, w[k]); }
    if (dst && k < max) p.memory.setByte(dst + k, 0); return k; };
  // ---- sscanf_l (str, locale, format, ...): the C locale's sscanf (the variadic arguments are on the stack, so only the registers shift)
  const dropArg = (fn, index) => (p, c) => { for (let i = index; i < 7; i++) c.x[i] = c.x[i + 1]; return lib[fn](p, c); };
  lib.sscanf_l = dropArg('sscanf', 1); lib.vsscanf_l = dropArg('vsscanf', 1); lib.fscanf_l = dropArg('fscanf', 1); lib.scanf_l = dropArg('scanf', 0);
}
