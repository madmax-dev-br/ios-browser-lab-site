// Fixups of a mapped Mach-O image: LC_DYLD_CHAINED_FIXUPS (<mach-o/fixup-chains.h>) and the legacy LC_DYLD_INFO rebase / bind / weak-bind / lazy-bind opcodes.
// Both walk the image's own data and report each fixup to the loader: rebase(address, imageOffset) and bind(address, import, addend). No value is invented here.
import { APKError } from '../engine/apk-error.js?b=b559913a3d72c9738b69d1ff83cff63691205040';
import { cstr, uleb, ulebBig, sleb } from './macho.js?b=b559913a3d72c9738b69d1ff83cff63691205040';
// offsets that a bind opcode adds may be negative (two's complement in 64 bits): added as BigInt and wrapped, never through a rounded Number
const addAddr = (offset, b, p) => { const [n, next] = ulebBig(b, p); return [Number(BigInt.asIntN(64, BigInt(offset) + n)), next]; };

export const CHAINED_PTR = { 1: 'DYLD_CHAINED_PTR_ARM64E', 2: 'DYLD_CHAINED_PTR_64', 3: 'DYLD_CHAINED_PTR_32', 4: 'DYLD_CHAINED_PTR_32_CACHE', 5: 'DYLD_CHAINED_PTR_32_FIRMWARE', 6: 'DYLD_CHAINED_PTR_64_OFFSET', 7: 'DYLD_CHAINED_PTR_ARM64E_KERNEL', 8: 'DYLD_CHAINED_PTR_64_KERNEL_CACHE', 9: 'DYLD_CHAINED_PTR_ARM64E_USERLAND', 10: 'DYLD_CHAINED_PTR_ARM64E_FIRMWARE', 11: 'DYLD_CHAINED_PTR_X86_64_KERNEL_CACHE', 12: 'DYLD_CHAINED_PTR_ARM64E_USERLAND24', 13: 'DYLD_CHAINED_PTR_ARM64E_SHARED_CACHE', 14: 'DYLD_CHAINED_PTR_ARM64E_SEGMENTED' };
const IMPORT_FORMAT = { 1: 'DYLD_CHAINED_IMPORT', 2: 'DYLD_CHAINED_IMPORT_ADDEND', 3: 'DYLD_CHAINED_IMPORT_ADDEND64' };
export const ORDINAL = { SELF: 0, MAIN_EXECUTABLE: -1, FLAT_LOOKUP: -2, WEAK_LOOKUP: -3 };

/** The imports table of the chained fixups: [{ ordinal, name, weak, addend }]. */
export function chainedImports(m) {
  const [off, size] = m.chainedFixups, b = m.bytes, dv = new DataView(b.buffer, b.byteOffset + off, size);
  const version = dv.getUint32(0, true), startsOffset = dv.getUint32(4, true), importsOffset = dv.getUint32(8, true), symbolsOffset = dv.getUint32(12, true);
  const count = dv.getUint32(16, true), format = dv.getUint32(20, true), symbolsFormat = dv.getUint32(24, true);
  if (version !== 0) throw new APKError(`${m.path}: chained fixups version ${version} is not known`, { kind: 'macho-fixups' });
  if (symbolsFormat !== 0) throw new APKError(`${m.path}: chained fixups with compressed (zlib) symbol names are not supported`, { kind: 'macho-fixups' });
  if (!IMPORT_FORMAT[format]) throw new APKError(`${m.path}: chained fixups imports format ${format} is not known`, { kind: 'macho-fixups' });
  const imports = [], names = off + symbolsOffset;
  for (let i = 0; i < count; i++) {
    let ordinal, weak, nameOffset, addend = 0n;
    if (format === 3) { const lo = dv.getUint32(importsOffset + 16 * i, true), hi = dv.getUint32(importsOffset + 16 * i + 4, true); ordinal = lo & 0xffff; weak = (lo >>> 16) & 1; nameOffset = hi; addend = dv.getBigInt64(importsOffset + 16 * i + 8, true); if (ordinal > 0xfff0) ordinal -= 0x10000; }
    else { const stride = format === 2 ? 8 : 4, v = dv.getUint32(importsOffset + stride * i, true); ordinal = v & 0xff; weak = (v >>> 8) & 1; nameOffset = v >>> 9; if (format === 2) addend = BigInt(dv.getInt32(importsOffset + 8 * i + 4, true)); if (ordinal > 0xf0) ordinal -= 0x100; }
    imports.push({ ordinal, weak: !!weak, name: cstr(b, names + nameOffset), addend });
  }
  return { imports, startsOffset, format };
}

/**
 * Walks every chain of the image. `mem` reads and writes 64-bit values at absolute addresses of the mapped image (base = the image's mach_header address).
 * Reports rebase(address, targetOffset, high8) — targetOffset is relative to the image's preferred base for DYLD_CHAINED_PTR_64 (a vmaddr minus the
 * unslid base) and relative to the mach_header for DYLD_CHAINED_PTR_64_OFFSET — and bind(address, importIndex, addend).
 */
export function walkChains(m, mem, base, unslidBase, { rebase, bind }, { startsOffset: givenStartsOffset } = {}) {
  const [off] = m.chainedFixups, b = m.bytes, dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const startsOffset = givenStartsOffset ?? chainedImports(m).startsOffset, starts = off + startsOffset, segCount = dv.getUint32(starts, true), formats = new Set();
  const fast = !mem.decodeCache && !mem.watched && !mem.shared && mem.u8;
  const u32 = fast ? (mem._u32 && mem._u32.buffer === mem.u8.buffer && mem._u32.byteLength === mem.u8.byteLength ? mem._u32 : (mem._u32 = new Uint32Array(mem.u8.buffer, mem.u8.byteOffset, mem.u8.byteLength >>> 2))) : null;
  const memBase = mem.base, memSize = mem.size;
  for (let s = 0; s < segCount; s++) {
    const infoOffset = dv.getUint32(starts + 4 + 4 * s, true); if (!infoOffset) continue;
    const si = starts + infoOffset, pageSize = dv.getUint16(si + 4, true), pointerFormat = dv.getUint16(si + 6, true), segmentOffset = Number(dv.getBigUint64(si + 8, true)), pageCount = dv.getUint16(si + 20, true);
    formats.add(pointerFormat);
    if (pointerFormat !== 2 && pointerFormat !== 6) throw new APKError(`${m.path}: segment ${m.segments[s]?.name ?? s} uses chained pointer format ${CHAINED_PTR[pointerFormat] ?? pointerFormat}, which the loader does not apply (arm64 runs DYLD_CHAINED_PTR_64 and DYLD_CHAINED_PTR_64_OFFSET; arm64e formats carry pointer authentication)`, { kind: 'macho-fixups', format: CHAINED_PTR[pointerFormat] ?? pointerFormat });
    for (let p = 0; p < pageCount; p++) {
      const start = dv.getUint16(si + 22 + 2 * p, true); if (start === 0xffff) continue;
      let at = base + segmentOffset + p * pageSize + start;
      for (;;) {   // 32-bit halves (no BigInt per pointer): bind bit 63, next 51..62, then rebase target 0..35 + high8 36..43, or bind ordinal 0..23 + addend 24..31
        let lo, hi;
        if (u32 && (at & 3) === 0) {
          const offAt = at - memBase; if (offAt < 4096 || offAt + 8 > memSize) mem.fault(at, 8, 'read');
          const idx = offAt >>> 2; lo = u32[idx]; hi = u32[idx + 1];
        } else { lo = mem.readU32(at); hi = mem.readU32(at + 4); }
        const next = (hi >>> 19) & 0xfff;
        if (hi >>> 31) bind(at, lo & 0xffffff, lo >> 24);
        else { const target = lo + (hi & 0xf) * 4294967296, high8 = (hi >>> 4) & 0xff; rebase(at, pointerFormat === 2 ? target - unslidBase : target, high8); }
        if (!next) break;
        at += next * 4;
      }
    }
  }
  return [...formats].map(f => CHAINED_PTR[f]);
}

/** The rebase opcodes: callback(segmentIndex, segmentOffset) for each pointer to slide. */
export function walkRebaseOpcodes(m, start, size, callback) {
  const b = m.bytes, end = start + size; let p = start, type = 0, seg = 0, offset = 0, n;
  const step = () => { if (type !== 1) throw new APKError(`${m.path}: rebase type ${type} (only REBASE_TYPE_POINTER is valid on arm64)`, { kind: 'macho-fixups' }); callback(seg, offset); };
  while (p < end) {
    const byte = b[p++], op = byte & 0xf0, imm = byte & 0x0f;
    switch (op) {
      case 0x00: return;
      case 0x10: type = imm; break;
      case 0x20: seg = imm; [offset, p] = uleb(b, p); break;
      case 0x30: [offset, p] = addAddr(offset, b, p); break;
      case 0x40: offset += imm * 8; break;
      case 0x50: for (let i = 0; i < imm; i++) { step(); offset += 8; } break;
      case 0x60: [n, p] = uleb(b, p); for (let i = 0; i < n; i++) { step(); offset += 8; } break;
      case 0x70: step(); [offset, p] = addAddr(offset + 8, b, p); break;
      case 0x80: { let count, skip; [count, p] = uleb(b, p); [skip, p] = uleb(b, p); for (let i = 0; i < count; i++) { step(); offset += 8 + skip; } break; }
      default: throw new APKError(`${m.path}: unknown rebase opcode 0x${byte.toString(16)}`, { kind: 'macho-fixups' });
    }
  }
}

/** The bind opcodes (bind, weak bind, lazy bind): callback({ seg, offset, ordinal, name, weak, addend, nonWeakDefinition }) for each bind. */
export function walkBindOpcodes(m, start, size, callback, { lazy = false } = {}) {
  const b = m.bytes, end = start + size; let p = start, ordinal = 0, name = '', flags = 0, type = 1, addend = 0n, seg = 0, offset = 0, n;
  const step = () => { if (type !== 1) throw new APKError(`${m.path}: bind type ${type} (only BIND_TYPE_POINTER is valid on arm64)`, { kind: 'macho-fixups' }); callback({ seg, offset, ordinal, name, weak: !!(flags & 1), nonWeakDefinition: !!(flags & 8), addend }); };
  while (p < end) {
    const byte = b[p++], op = byte & 0xf0, imm = byte & 0x0f;
    switch (op) {
      case 0x00: if (!lazy) return; break;   // lazy bind info: each entry ends with DONE
      case 0x10: ordinal = imm; break;
      case 0x20: [ordinal, p] = uleb(b, p); break;
      case 0x30: ordinal = imm ? (imm | 0xf0) - 0x100 : 0; break;
      case 0x40: { flags = imm; let e = p; while (b[e] !== 0) e++; name = cstr(b, p, e); p = e + 1; break; }
      case 0x50: type = imm; break;
      case 0x60: [addend, p] = sleb(b, p); break;
      case 0x70: seg = imm; [offset, p] = uleb(b, p); break;
      case 0x80: [offset, p] = addAddr(offset, b, p); break;
      case 0x90: step(); offset += 8; break;
      case 0xa0: step(); [offset, p] = addAddr(offset + 8, b, p); break;
      case 0xb0: step(); offset += 8 + imm * 8; break;
      case 0xc0: { let count, skip; [count, p] = uleb(b, p); [skip, p] = uleb(b, p); for (let i = 0; i < count; i++) { step(); offset += 8 + skip; } break; }
      case 0xd0: throw new APKError(`${m.path}: BIND_OPCODE_THREADED (arm64e threaded binds) is not supported`, { kind: 'macho-fixups' });
      default: throw new APKError(`${m.path}: unknown bind opcode 0x${byte.toString(16)}`, { kind: 'macho-fixups' });
    }
  }
}
