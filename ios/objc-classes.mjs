// The classes of a Mach-O image as its metadata declares them, read from the file before (or without) running it, for the Code tab's Classes list:
//   Objective-C classes (__objc_classlist: class_t -> class_ro_t name, superclass), including Swift classes with Objective-C metadata;
//   categories (__objc_catlist, __objc_catlist2: category_t name and the class it extends);
//   Swift nominal types (__swift5_types: class, struct and enum context descriptors with their parent chain).
// Pointers are read the way dyld would fix them up: chained fixups (LC_DYLD_CHAINED_FIXUPS: DYLD_CHAINED_PTR_64, _64_OFFSET, ARM64E, ARM64E_USERLAND,
// ARM64E_USERLAND24; a bind is named by its import), or plain pointers in an image without them (a bind there is told as "bound at load").
// The layouts are objc4's (objc-runtime-new.h, APSL) and Swift's docs/ABI/TypeMetadata.rst; mach-o/fixup-chains.h for the pointer formats.
// Nothing is executed. A section the reader cannot follow is named in `problems`, never skipped silently. Classes an app creates at run time
// (objc_allocateClassPair) are not in any of these sections and are not listed: the caller says so.

const KIND = { 0: 'module', 1: 'extension', 2: 'anonymous', 3: 'protocol', 4: 'opaque type', 16: 'class', 17: 'struct', 18: 'enum' };
const SECTIONS_CLASSES = ['__objc_classlist'], SECTIONS_CATEGORIES = ['__objc_catlist', '__objc_catlist2'];

/** _TtC5Shape4Card -> Shape.Card, _TtCV5Shape4Card4Part -> Shape.Card.Part (the mangling a Swift class's Objective-C name uses), else the name as it is. */
export function objcClassDisplayName(raw) {
  const m = /^_TtG?([CVOP]+)(s?)(.*)$/.exec(raw ?? '');   // C class, V struct, O enum, P protocol: one identifier per letter after the module
  if (!m) return raw ?? '';
  let rest = m[3]; const parts = m[2] ? ['Swift'] : [];
  while (rest.length) {
    const priv = /^P(\d+)/.exec(rest);   // a private declaration: P<n><discriminator of n characters>, then its name
    if (priv) { rest = rest.slice(priv[0].length + Number(priv[1])); continue; }
    const d = /^(\d+)/.exec(rest); if (!d) break;
    const len = Number(d[1]); rest = rest.slice(d[1].length);
    if (!len || len > rest.length) break;
    parts.push(rest.slice(0, len)); rest = rest.slice(len);
  }
  return parts.length >= 2 ? parts.join('.') : raw;
}

/** Reads the class metadata of one thin image (`bytes`, `image` from parseMachO). Returns { classes, categories, swiftTypes, problems, pointerFormats }. */
export function readClassMetadata(bytes, image) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const problems = [];
  const segs = image.segments.map((s) => ({ name: s.name, vm: Number(s.vmaddr), vmsize: Number(s.vmsize), off: s.fileoff, filesize: s.filesize }));
  const base = Number(image.textVmaddr ?? 0n);
  const segIndexOf = (vm) => segs.findIndex((s) => vm >= s.vm && vm < s.vm + Math.max(s.vmsize, s.filesize));
  const fileOff = (vm) => { const s = segs[segIndexOf(vm)]; if (!s || vm - s.vm >= s.filesize) return -1; return s.off + (vm - s.vm); };
  const u32 = (vm) => { const o = fileOff(vm); return o >= 0 && o + 4 <= bytes.length ? view.getUint32(o, true) : null; };
  const i32 = (vm) => { const o = fileOff(vm); return o >= 0 && o + 4 <= bytes.length ? view.getInt32(o, true) : null; };
  const u64 = (vm) => { const o = fileOff(vm); return o >= 0 && o + 8 <= bytes.length ? view.getBigUint64(o, true) : null; };
  const cstr = (vm, max = 512) => {
    const o = fileOff(vm); if (o < 0) return null;
    let e = o; while (e < bytes.length && e - o < max && bytes[e] !== 0) e++;
    return new TextDecoder().decode(bytes.subarray(o, e));
  };

  // chained fixups: the pointer format of each segment and the import names
  const formats = new Map(), imports = [];
  if (image.chainedFixups?.size) {
    try {
      const h = image.chainedFixups.offset;
      const startsOff = view.getUint32(h + 4, true), importsOff = view.getUint32(h + 8, true), symbolsOff = view.getUint32(h + 12, true);
      const importsCount = view.getUint32(h + 16, true), importsFormat = view.getUint32(h + 20, true);
      const segCount = view.getUint32(h + startsOff, true);
      for (let i = 0; i < segCount; i++) {
        const info = view.getUint32(h + startsOff + 4 + i * 4, true);
        if (info) formats.set(i, view.getUint16(h + startsOff + info + 6, true));
      }
      const stride = importsFormat === 3 ? 16 : importsFormat === 2 ? 8 : 4;
      const nameAt = (n) => { let e = h + symbolsOff + n; const s = e; while (e < bytes.length && bytes[e] !== 0) e++; return new TextDecoder().decode(bytes.subarray(s, e)); };
      for (let i = 0; i < importsCount; i++) {
        const q = h + importsOff + i * stride;
        imports.push(importsFormat === 3 ? nameAt(view.getUint32(q + 4, true)) : nameAt(view.getUint32(q, true) >>> 9));
      }
    } catch (error) { problems.push(`chained fixups header unreadable (${error.message}): pointers read as plain addresses`); formats.clear(); }
  }
  // without chained fixups: the bind opcodes of LC_DYLD_INFO(_ONLY) name what each bound pointer (0 in the file) gets
  const binds = formats.size ? new Map() : readBindOpcodes(bytes, view, segs, problems);
  const unsupportedFormats = new Set();
  /** The pointer stored at `vm` as dyld would fix it: { target } (an address in this image), { bind: name }, or null (no pointer / unknown). */
  function pointerAt(vm) {
    const v = u64(vm);
    if (!formats.size && binds.has(vm)) return { bind: binds.get(vm) };
    if (v === null || v === 0n) return null;
    if (!formats.size) return { target: Number(v & 0x00ffffffffffffffn) };   // a plain pointer (rebase opcodes or none)
    const fmt = formats.get(segIndexOf(vm));
    if (fmt === 2 || fmt === 6) {   // DYLD_CHAINED_PTR_64 (target: vmaddr), DYLD_CHAINED_PTR_64_OFFSET (target: offset from the image's start)
      if (v >> 63n) return { bind: imports[Number(v & 0xffffffn)] ?? null };
      const t = Number(v & 0xfffffffffn);
      return { target: fmt === 6 ? base + t : t };
    }
    if (fmt === 1 || fmt === 9 || fmt === 12) {   // DYLD_CHAINED_PTR_ARM64E, _USERLAND, _USERLAND24
      const auth = (v >> 63n) & 1n, bind = (v >> 62n) & 1n;
      if (bind) return { bind: imports[Number(v & (fmt === 12 ? 0xffffffn : 0xffffn))] ?? null };
      if (auth) return { target: base + Number(v & 0xffffffffn) };
      const t = Number(v & 0x7ffffffffffn);
      return { target: fmt === 1 ? t : base + t };
    }
    if (fmt !== undefined) unsupportedFormats.add(fmt);
    return null;
  }
  const sections = (names) => image.sections.filter((s) => names.includes(s.name));
  const pointerList = (sec) => { const out = [], a = Number(sec.addr), n = Math.floor(Number(sec.size) / 8); for (let i = 0; i < n; i++) out.push(a + i * 8); return out; };
  const className = new Map();
  /** The name of the class whose class_t is at `cls` (its class_ro_t's name), or null. */
  function readClassName(cls) {
    if (className.has(cls)) return className.get(cls);
    let name = null;
    const data = pointerAt(cls + 32);
    if (data?.target) { const ro = data.target - (data.target % 8); const np = pointerAt(ro + 24); if (np?.target) name = cstr(np.target); }
    className.set(cls, name);
    return name;
  }
  const refName = (p) => (!p ? null : p.bind ? p.bind.replace(/^_OBJC_CLASS_\$_/, '') : p.target ? readClassName(p.target) : null);

  const classes = [];
  for (const sec of sections(SECTIONS_CLASSES)) {
    let unreadable = 0;
    for (const slot of pointerList(sec)) {
      const p = pointerAt(slot); const cls = p?.target;
      const raw = cls ? readClassName(cls) : null;
      if (!raw) { unreadable++; continue; }
      const sup = pointerAt(cls + 8), data = pointerAt(cls + 32);
      classes.push({ name: objcClassDisplayName(raw), rawName: raw, superclass: sup ? refName(sup) : null, swift: (data?.target ?? 0) % 4 !== 0 || raw.startsWith('_Tt'), address: cls });
    }
    if (unreadable) problems.push(`${sec.segment},${sec.name}: ${unreadable} of ${Math.floor(Number(sec.size) / 8)} entries could not be followed to a class name`);
  }
  const categories = [];
  for (const sec of sections(SECTIONS_CATEGORIES)) {
    let unreadable = 0;
    for (const slot of pointerList(sec)) {
      const cat = pointerAt(slot)?.target; const np = cat ? pointerAt(cat) : null; const name = np?.target ? cstr(np.target) : null;
      if (!name) { unreadable++; continue; }
      const cls = refName(pointerAt(cat + 8));
      categories.push({ name, extends: cls ? objcClassDisplayName(cls) : null });
    }
    if (unreadable) problems.push(`${sec.segment},${sec.name}: ${unreadable} entries could not be followed to a category name`);
  }
  // Swift: __swift5_types holds relative pointers (low 2 bits: 0 direct, 1 indirect) to nominal type descriptors
  const swiftTypes = [];
  const relTarget = (vm) => { const r = i32(vm); return r === null ? null : vm + r; };
  const descriptorAt = (vm) => {   // a relative pointer that may be indirect (low bit set): the descriptor address in this image, or null (external)
    const r = i32(vm); if (r === null || r === 0) return null;
    if (r & 1) { const p = pointerAt(vm + (r & ~1)); return p?.target ?? null; }
    return vm + r;
  };
  const contextName = (desc) => {
    const parts = []; let cur = desc;
    for (let guard = 0; cur && guard < 12; guard++) {
      const flags = u32(cur); if (flags === null) break;
      const kind = flags & 0x1f;
      if (kind === 0 || kind >= 16) { const np = relTarget(cur + 8); const n = np ? cstr(np, 256) : null; if (n) parts.unshift(n); if (kind === 0) break; }
      else if (kind === 1) { parts.unshift('(extension)'); break; }
      else if (kind === 2) { parts.unshift('(private)'); }
      else break;
      cur = descriptorAt(cur + 4);
    }
    return parts.join('.');
  };
  for (const sec of image.sections.filter((s) => s.name === '__swift5_types')) {
    let unreadable = 0, other = 0;
    const a = Number(sec.addr), n = Math.floor(Number(sec.size) / 4);
    for (let i = 0; i < n; i++) {
      const slot = a + i * 4, r = i32(slot);
      if (r === null) { unreadable++; continue; }
      if ((r & 3) >= 2) { other++; continue; }   // an Objective-C class record (by name or indirect): listed from __objc_classlist
      let desc = slot + (r & ~3);
      if ((r & 3) === 1) { desc = pointerAt(desc)?.target ?? null; if (!desc) { other++; continue; } }   // indirect to another image: that image lists it
      const flags = desc ? u32(desc) : null;
      if (flags === null) { unreadable++; continue; }
      const kind = flags & 0x1f;
      if (kind < 16 || kind > 18) { other++; continue; }   // an opaque type's descriptor (`some View`) and other contexts: not a nominal type
      const name = contextName(desc);
      if (!name) { unreadable++; continue; }
      swiftTypes.push({ name, kind: KIND[kind], generic: (flags & 0x80) !== 0 });
    }
    if (unreadable) problems.push(`${sec.segment},${sec.name}: ${unreadable} of ${n} records could not be read as a class, struct or enum descriptor`);
  }
  for (const f of unsupportedFormats) problems.push(`chained fixup pointer format ${f} is not read here: pointers in those segments were not followed`);
  return { classes, categories, swiftTypes, problems, pointerFormats: [...new Set(formats.values())].sort((x, y) => x - y) };
}

/** LC_DYLD_INFO(_ONLY) bind and weak bind opcodes (mach-o/loader.h): Map(vmaddr -> symbol name). Lazy binds (stubs) are not class pointers and are not read. */
function readBindOpcodes(bytes, view, segs, problems) {
  const out = new Map();
  let p = 32; const ncmds = view.getUint32(16, true);
  let info = null;
  for (let i = 0; i < ncmds && p + 8 <= bytes.length; i++) { const cmd = view.getUint32(p, true), size = view.getUint32(p + 4, true); if (cmd === 0x22 || cmd === 0x80000022) info = { bind: [view.getUint32(p + 16, true), view.getUint32(p + 20, true)], weak: [view.getUint32(p + 24, true), view.getUint32(p + 28, true)] }; p += size; }
  if (!info) return out;
  for (const [off, size] of [info.bind, info.weak]) {
    let q = off; const end = off + size;
    let seg = 0, addr = 0, name = '';
    // a ULEB128 as the linker writes address deltas: 64-bit wrapping, so a step back is a huge value (read here as negative)
    const uleb = () => { let r = 0n, sh = 0n, b; do { b = bytes[q++]; r |= BigInt(b & 0x7f) << sh; sh += 7n; } while (b & 0x80 && q < end); return Number(BigInt.asIntN(64, r)); };
    const bind = () => { const s = segs[seg]; if (s) out.set(s.vm + addr, name); addr += 8; };
    while (q < end) {
      const b = bytes[q++], op = b & 0xf0, imm = b & 0x0f;
      if (op === 0x00) { if (off === info.bind[0]) { /* DONE ends a bind run; another may follow */ } continue; }
      else if (op === 0x10 || op === 0x30 || op === 0x50) { /* ordinal, special ordinal, type */ }
      else if (op === 0x20) uleb();
      else if (op === 0x40) { const s = q; while (q < end && bytes[q] !== 0) q++; name = new TextDecoder().decode(bytes.subarray(s, q)); q++; }
      else if (op === 0x60) uleb();   // addend (SLEB: same byte length)
      else if (op === 0x70) { seg = imm; addr = uleb(); }
      else if (op === 0x80) addr += uleb();
      else if (op === 0x90) bind();
      else if (op === 0xa0) { bind(); addr += uleb(); }
      else if (op === 0xb0) { bind(); addr += imm * 8; }
      else if (op === 0xc0) { const count = uleb(), skip = uleb(); for (let k = 0; k < count; k++) { bind(); addr += skip; } }
      else { problems.push(`bind opcode 0x${b.toString(16)} is not read here: the binds after it are not named`); break; }
    }
  }
  return out;
}

/**
 * One list of what an image declares, for the Code tab: rows { name, kind ('ObjC class' | 'Swift class' | 'Swift struct' | 'Swift enum' | 'category'), superclass, detail }.
 * A Swift class seen both in __objc_classlist and __swift5_types is one row (its superclass from the Objective-C metadata).
 */
export function classRows(meta) {
  const rows = [], byName = new Map();
  for (const c of meta.classes) { const row = { name: c.name, kind: c.swift ? 'Swift class' : 'ObjC class', superclass: c.superclass ? objcClassDisplayName(c.superclass) : null, detail: c.rawName !== c.name ? c.rawName : '' }; rows.push(row); byName.set(c.name, row); }
  for (const t of meta.swiftTypes) {
    if (t.kind === 'class' && byName.has(t.name)) continue;
    rows.push({ name: t.name, kind: `Swift ${t.kind}`, superclass: null, detail: t.generic ? 'generic' : '' });
  }
  for (const c of meta.categories) rows.push({ name: `${c.extends ?? '?'} (${c.name})`, kind: 'category', superclass: null, detail: c.extends ? '' : 'class not resolved' });
  return rows;
}
