// The dynamic loader: maps Mach-O images into the process, builds the dependency graph from LC_LOAD_DYLIB / weak / re-export / upward commands (install names with
// @rpath, @executable_path and @loader_path resolved inside the app bundle and the system image), applies chained fixups or the legacy rebase/bind opcodes, binds
// two-level (flat fallback recorded), runs initializers and terminators, sets up thread-local variables, and answers the dyld API (macho/dyld-api.js).
// Libraries the lab implements itself (libSystem) are "HLE images": their exports are lab functions and data objects.
import { APKError } from '../engine/apk-error.js';
import { parseMachO, LazyExports, readSymbols, MH, S, EXPORT, VM_PROT } from './macho.js';
import { chainedImports, walkChains, walkRebaseOpcodes, walkBindOpcodes, ORDINAL } from './fixups.js';
import { PAGE } from './process.js';

const dirname = p => p.slice(0, p.lastIndexOf('/')) || '/';
const basename = p => p.slice(p.lastIndexOf('/') + 1);
function normalize(path) { const out = []; for (const part of path.split('/')) { if (part === '' || part === '.') continue; if (part === '..') out.pop(); else out.push(part); } return '/' + out.join('/'); }
const prot = p => `${p & VM_PROT.READ ? 'r' : '-'}${p & VM_PROT.WRITE ? 'w' : '-'}${p & VM_PROT.EXECUTE ? 'x' : '-'}`;

export class Dyld {
  static linkeditInPlace = true;   // compact(): read __LINKEDIT from the guest mapping (false: the earlier copy, kept for A/B measurements)
  /**
   * `vfs(path)`: the bytes of a file of the virtual device (the app bundle and the system image), or null. `hle`: install name -> { name, lookup(symbol) -> address|null }
   * for libraries the lab implements. Paths are virtual: the app bundle is wherever the runner mounts it, the system image is the root.
   */
  constructor(process, { vfs, hle = new Map(), log = null, libSystemFiles = ['/usr/lib/system/libunwind.dylib', '/usr/lib/system/libsystem_blocks.dylib'], exists = null, release = () => {}, identity = null } = {}) {
    this.identity = identity;   // identity(path): a key that is equal for two paths of one file (realpath), or null
    this.exists = exists ?? (path => !!vfs(path)); this.release = release;   // exists: is there such a file (without reading it); release: the loader no longer needs the file's bytes
    this.libSystemFiles = libSystemFiles;
    this.process = process; process.dyld = this; this.vfs = vfs; this.hle = hle; this.verbose = typeof log === 'function' && log.length > 0; this.log = this.verbose ? log : () => {};
    this.images = [];   // Mach-O images in load order (the main executable first)
    this.byPath = new Map(); this.addImageCallbacks = []; this.removeImageCallbacks = []; this.objcCallbacks = null;
    this.events = [];   // what the loader did that a report lists (flat fallbacks, weak imports left NULL, missing weak libraries)
    this.tlvKeys = new Map();
  }
  // ---- loading
  loadMain(path) {
    const main = this.loadImage(path, { main: true });
    // libSystem's sub-libraries that exist as real Mach-O files in the system image (an open libunwind): loaded with the program, searched after the lab's functions
    this.libSystemImages = [];
    for (const sub of this.libSystemFiles ?? []) if (this.exists(sub)) { const img = this.loadImage(sub); this.libSystemImages.push(img); this.loadDependencies(img); }
    this.main = main;
    this.loadDependencies(main);
    for (const image of this.images) if (!image.fixed) this.applyFixups(image);
    return main;
  }
  /** dlopen: an image and its dependencies, fixed up; initializers run (returns the image). */
  dlopen(path, from) {
    const resolved = this.resolveInstallName(path, from ?? this.main, []);
    if (!resolved) return null;
    if (resolved.hle) return resolved.hle;
    const before = this.images.length;
    const image = resolved.image ?? this.loadImage(resolved.path);
    this.loadDependencies(image);
    for (const img of this.images.slice(before)) if (!img.fixed) this.applyFixups(img);
    for (const img of this.images.slice(before)) this.notifyAdded(img);
    this.runInitializers(image);
    image.refs = (image.refs ?? 0) + 1;
    return image;
  }
  loadImage(path, { main = false } = {}) {
    if (this.byPath.has(path)) return this.byPath.get(path);
    // one image per file, as dyld: a path that is the same file as a loaded image (a symbolic link: same realpath, or the embedder's alias record when its
    // bundle dereferenced the links) is that image. A distinct file with the same bytes is a distinct image, as on a device.
    const real = this.identity?.(path);
    if (real) { const same = this.images.find(i => i.identity === real); if (same) return this.alias(path, same, 'the same file'); }
    const bytes = this.vfs(path);
    if (!bytes) throw new APKError(`dyld: cannot read ${path}`, { kind: 'dyld-missing' });
    const m = parseMachO(bytes, path);
    if (m.encryption && m.encryption.cryptid !== 0) throw new APKError(`dyld: ${path} is encrypted (LC_ENCRYPTION_INFO_64 cryptid ${m.encryption.cryptid}: an App Store FairPlay binary); the lab runs only unencrypted developer builds and never decrypts`, { kind: 'macho-encrypted' });
    if (main && m.filetype !== MH.EXECUTE) throw new APKError(`dyld: ${path} is not an executable (filetype ${m.filetype})`, { kind: 'macho-format' });
    if (!main && m.filetype !== MH.DYLIB && m.filetype !== MH.BUNDLE) throw new APKError(`dyld: ${path} is not a dylib (filetype ${m.filetype})`, { kind: 'macho-format' });
    if (m.unknownCommands.length) this.events.push(`${basename(path)}: load commands the loader does not know: ${m.unknownCommands.join(', ')}`);
    const segs = m.segments.filter(s => s.name !== '__PAGEZERO' && s.vmsize > 0);
    const low = Math.min(...segs.map(s => s.vmaddr)), high = Math.max(...segs.map(s => s.vmaddr + s.vmsize));
    const text = m.segments.find(s => s.name === '__TEXT' && s.fileoff === 0) ?? segs[0];
    const p = this.process, size = Math.ceil((high - low) / PAGE) * PAGE;
    // the main executable at its preferred address when it is free (the window starts there); every other image wherever the address space has room (a slide)
    let start = low;
    if (!p.mapFixed(low, size, basename(path))) start = p.mapRegion(size, PAGE, basename(path));
    const slide = start - low, base = text.vmaddr + slide;
    for (const seg of segs) {
      const at = seg.vmaddr + slide;
      if (seg.filesize) p.memory.copyIn(at, m.bytes.subarray(seg.fileoff, seg.fileoff + Math.min(seg.filesize, seg.vmsize)));
      seg.address = at; seg.protection = prot(seg.initprot);
    }
    const image = { path, identity: real ?? null, shortName: basename(path), m, base, slide, start, end: start + size, installName: m.installName ?? path, main, deps: [], segments: segs, initialized: false, fixed: false, refs: 1 };
    image.exports = m.exportsTrie ? new LazyExports(m.bytes, m.exportsTrie[0], m.exportsTrie[1]) : m.dyldInfo?.exportInfo[1] ? new LazyExports(m.bytes, m.dyldInfo.exportInfo[0], m.dyldInfo.exportInfo[1]) : null;
    if (!image.exports) image.exports = this.exportsFromSymtab(image);
    this.images.push(image); this.byPath.set(path, image);
    this.log(`dyld: mapped ${path} at 0x${base.toString(16)} (slide 0x${slide.toString(16)}, ${segs.map(s => `${s.name} ${s.protection}`).join(', ')}; platform ${m.build?.platformName ?? '?'} ${m.build?.minos ?? ''}${m.codeSignature ? `; LC_CODE_SIGNATURE ${m.codeSignature.datasize} bytes, not verified` : ''})`);
    return image;
  }
  alias(path, image, why) { this.byPath.set(path, image); (image.aliases ??= []).push(path); this.events.push(`${path} is ${why} as ${image.path}: one image`); return image; }
  exportsFromSymtab(image) {   // images without an export trie (old linkers): the external defined symbols of LC_SYMTAB
    const out = new Map();
    for (const s of readSymbols(image.m)) { if (!(s.type & 0x01) || (s.type & 0xe0)) continue; if ((s.type & 0x0e) === 0x0e) out.set(s.name, { flags: s.desc & 0x80 ? EXPORT.WEAK_DEFINITION : 0, offset: s.value - (image.base - image.slide) }); else if ((s.type & 0x0e) === 0x02) out.set(s.name, { flags: EXPORT.ABSOLUTE, offset: s.value }); }   // N_SECT, N_ABS
    return out;
  }
  loadDependencies(root) {
    const queue = [root];
    while (queue.length) {
      const image = queue.shift(); if (image.depsLoaded) continue; image.depsLoaded = true;
      for (const d of image.m.dylibs) {
        const resolved = this.resolveInstallName(d.name, image, []);
        if (!resolved) {
          if (d.kind === 'weak') { image.deps.push({ kind: d.kind, name: d.name, missing: true }); this.events.push(`weak library ${d.name} (of ${image.shortName}) not found: its imports are NULL`); continue; }
          image.deps.push({ kind: d.kind, name: d.name, missing: true, absent: true });
          this.events.push(`library ${d.name} (of ${image.shortName}) is not in the app or the system image: every import from it is unresolved`);
          continue;
        }
        if (resolved.hle) { image.deps.push({ kind: d.kind, name: d.name, hle: resolved.hle }); continue; }
        const dep = resolved.image ?? this.loadImage(resolved.path);
        image.deps.push({ kind: d.kind, name: d.name, image: dep });
        queue.push(dep);
      }
    }
  }
  /** An install name -> { hle } | { path } | { image }, or null. dyld's search: @rpath through the rpaths of the loading chain, @executable_path, @loader_path, absolute paths. */
  resolveInstallName(name, loader, tried) {
    const hle = this.hle.get(name) ?? (name.startsWith('/usr/lib/system/') ? this.hle.get('/usr/lib/libSystem.B.dylib') : null);
    if (hle) return { hle };
    const candidates = [];
    if (name.startsWith('@executable_path/')) candidates.push(normalize(dirname(this.main?.path ?? loader.path) + '/' + name.slice(17)));
    else if (name.startsWith('@loader_path/')) candidates.push(normalize(dirname(loader.path) + '/' + name.slice(13)));
    else if (name.startsWith('@rpath/')) {
      const rest = name.slice(7);
      for (const img of [loader, ...this.loadChain(loader)]) for (const rp of img.m.rpaths) {
        const expanded = rp.startsWith('@executable_path') ? dirname(this.main?.path ?? img.path) + rp.slice(16) : rp.startsWith('@loader_path') ? dirname(img.path) + rp.slice(12) : rp;
        candidates.push(normalize(expanded + '/' + rest));
      }
    } else candidates.push(normalize(name));
    for (const path of candidates) {
      tried.push(path);
      if (this.byPath.has(path)) return { image: this.byPath.get(path) };
      const found = this.images.find(i => i.installName === name && !name.startsWith('@')); if (found) return { image: found };
      if (this.exists(path)) return { path };
    }
    return null;
  }
  loadChain(image) { const chain = []; for (const img of this.images) if (img !== image && img.deps.some(d => d.image === image)) chain.push(img); if (this.main && this.main !== image) chain.push(this.main); return chain; }
  // ---- symbols
  /** The address `name` has in `lib` (a dependency record or image), following re-exports; null when it does not export it. */
  lookupIn(dep, name, seen = new Set()) {
    if (!dep || dep.missing) return null;
    if (dep.hle) {   // libSystem: its sub-libraries that are real Mach-O files of the system image (libunwind, libsystem_blocks) are what it re-exports first, then the lab's functions
      if (dep.hle.subImages) for (const img of this.libSystemImages ?? []) { const w = this.lookupIn(img, name, seen); if (w !== null) return w; }
      return dep.hle.lookup(name);
    }
    const image = dep.image ?? dep;
    if (seen.has(image)) return null; seen.add(image);
    const e = image.exports.get(name);
    if (e) {
      if (e.flags & EXPORT.REEXPORT) { const target = image.deps[e.reexport.ordinal - 1]; return this.lookupIn(target, e.reexport.name, seen); }
      const kind = e.flags & EXPORT.KIND_MASK;
      if (kind === EXPORT.ABSOLUTE) return e.offset;   // the value itself (no slide), exact: a BigInt when above 2^53
      if (e.flags & EXPORT.STUB_AND_RESOLVER) {
        e.resolved ??= Number(this.process.call(image.base + e.resolver, [])); this.events.push(`resolver of ${name} in ${image.shortName} ran`);
        return e.resolved;
      }
      return image.base + e.offset;
    }
    for (const d of image.deps) if (d.kind === 'reexport') { const v = this.lookupIn(d, name, seen); if (v !== null) return v; }
    return null;
  }
  flatLookup(name, skip = null) {
    for (const image of this.images) { if (image === skip) continue; const v = this.lookupIn(image, name); if (v !== null) return { value: v, where: image.shortName }; }
    for (const [installName, h] of this.hle) { const v = h.lookup(name); if (v !== null) return { value: v, where: installName }; }
    return null;
  }
  /** Binds one import of `image`. */
  bindValue(image, ordinal, name, weak) {
    let dep, libName;
    if (ordinal > 0) { dep = image.deps[ordinal - 1]; libName = dep?.name ?? `ordinal ${ordinal}`; if (!dep) throw new APKError(`${image.shortName}: bind of ${name} to library ordinal ${ordinal}, which it does not load`, { kind: 'macho-fixups' }); }
    else if (ordinal === ORDINAL.SELF) { dep = image; libName = image.shortName; }
    else if (ordinal === ORDINAL.MAIN_EXECUTABLE) { dep = this.main; libName = 'the main executable'; }
    if (ordinal === ORDINAL.FLAT_LOOKUP || ordinal === ORDINAL.WEAK_LOOKUP) {
      const hit = this.flatLookup(name);
      if (hit) { if (ordinal === ORDINAL.FLAT_LOOKUP) this.note('flat', `${image.shortName}: ${name} bound by flat lookup to ${hit.where}`); return hit.value; }
      if (weak) { this.note('weak', `${image.shortName}: weak import ${name} (flat lookup) not found: NULL`); return 0; }
      return this.process.unresolvedAddress(name, ordinal === ORDINAL.FLAT_LOOKUP ? 'flat namespace' : 'weak-definition lookup', image.shortName);
    }
    const v = this.lookupIn(dep, name);
    if (v !== null) return v;
    if (dep && !dep.missing && !dep.hle) {   // two-level lookup failed: the flat fallback, recorded
      const hit = this.flatLookup(name, null);
      if (hit) { this.note('flat', `${image.shortName}: ${name} expected in ${libName}, found by flat fallback in ${hit.where}`); return hit.value; }
    }
    if (weak) { this.note('weak', `${image.shortName}: weak import ${name} from ${libName} not found: NULL`); return 0; }
    return this.process.unresolvedAddress(name, libName, image.shortName);
  }
  note(kind, text) { (this.notes ??= { flat: [], weak: [] })[kind].push(text); }
  // ---- fixups
  applyFixups(image) {
    image.fixed = true;
    const { m } = image, mem = this.process.memory, unslidBase = image.base - image.slide;
    const cache = new Map(), value = (ordinal, name, weak) => { const key = `${ordinal}\0${name}\0${weak}`; if (!cache.has(key)) cache.set(key, this.bindValue(image, ordinal, name, weak)); return cache.get(key); };
    let rebases = 0, binds = 0;
    if (m.chainedFixups) {
      const { imports } = chainedImports(m), resolved = imports.map(i => null);
      image.imports = imports;
      image.pointerFormats = walkChains(m, mem, image.base, unslidBase, {
        rebase: (at, target, high8) => { const v = image.base + target; mem.writeU32(at, v % 4294967296); mem.writeU32(at + 4, Math.floor(v / 4294967296) + high8 * 0x1000000); rebases++; },
        bind: (at, index, addend) => {
          const imp = imports[index]; if (!imp) throw new APKError(`${image.shortName}: chained bind to import ${index} of ${imports.length}`, { kind: 'macho-fixups' });
          resolved[index] ??= value(imp.ordinal, imp.name, imp.weak);
          const target = resolved[index]; mem.write64(at, target === 0 && imp.weak ? 0n : BigInt.asUintN(64, BigInt(target) + imp.addend + addend)); binds++;
        },
      });
    } else if (m.dyldInfo) {
      const seg = i => image.m.segments[i];
      const at = (s, off) => { const sg = seg(s); if (!sg) throw new APKError(`${image.shortName}: fixup in segment ${s}, which does not exist`, { kind: 'macho-fixups' }); return sg.vmaddr + image.slide + off; };
      const [ro, rs] = m.dyldInfo.rebase; walkRebaseOpcodes(m, ro, rs, (s, off) => { const a = at(s, off); mem.write64(a, BigInt.asUintN(64, mem.read64(a) + BigInt(image.slide))); rebases++; });
      image.imports = [];
      const doBind = b => { image.imports.push({ ordinal: b.ordinal, name: b.name, weak: b.weak }); const v = value(b.ordinal, b.name, b.weak); mem.write64(at(b.seg, b.offset), v === 0 && b.weak ? 0n : BigInt.asUintN(64, BigInt(v) + b.addend)); binds++; };
      const [bo, bs] = m.dyldInfo.bind; walkBindOpcodes(m, bo, bs, doBind);
      const [lo, ls] = m.dyldInfo.lazyBind; walkBindOpcodes(m, lo, ls, doBind, { lazy: true });   // lazy binds are bound at load (the result dyld_stub_binder would reach)
      const [wo, ws] = m.dyldInfo.weakBind;
      walkBindOpcodes(m, wo, ws, b => { if (b.nonWeakDefinition) return; const hit = this.flatLookup(b.name); if (hit) { mem.write64(at(b.seg, b.offset), BigInt.asUintN(64, BigInt(hit.value) + b.addend)); binds++; } });
      image.pointerFormats = ['LC_DYLD_INFO opcodes'];
    }
    this.setupThreadLocals(image);
    image.fixupCounts = { rebases, binds };
    this.compact(image);
    this.log(`dyld: ${image.shortName}: ${rebases} rebases, ${binds} binds (${image.pointerFormats?.join(', ') ?? 'no fixups'})`);
  }
  /** After fixups the loader reads only __LINKEDIT (symbols, export trie). __LINKEDIT is mapped into the guest memory, so the loader reads it there, in place:
   *  a view of the guest buffer placed so that file offset `fileoff` falls on the segment's address (the memory grows in place, so the view stays valid). Where that
   *  is not possible (a buffer copied on growth, an unusual layout), the segment is copied at its file offsets. Either way the file goes. */
  compact(image) {
    const m = image.m, le = m.segments.find(s => s.name === '__LINKEDIT'); if (!le || m.compacted) return;
    const mem = this.process.memory, from = le.address - mem.base - le.fileoff, end = from + le.fileoff + Math.min(le.filesize, le.vmsize);
    if (Dyld.linkeditInPlace && mem.resizable && le.address !== undefined && le.filesize <= le.vmsize && from >= 0 && end <= mem.size) {
      const keep = new Uint8Array(mem.resizable, from, le.fileoff + le.filesize);
      m.bytes = keep; m.compacted = true; m.inPlace = true; if (image.exports?.bytes) image.exports.bytes = keep; this.release(image.path); return;
    }
    const keep = new Uint8Array(m.bytes.length); keep.set(m.bytes.subarray(le.fileoff, le.fileoff + le.filesize), le.fileoff);
    m.bytes = keep; m.compacted = true; if (image.exports?.bytes) image.exports.bytes = keep; this.release(image.path);
  }
  // ---- thread-local variables: each __thread_vars descriptor { thunk, key, offset } gets the lab's tlv_get_addr and a per-image key; a thread's block is made on first use
  setupThreadLocals(image) {
    const tlvSect = image.m.sections.filter(s => s.type === S.THREAD_LOCAL_VARIABLES); if (!tlvSect.length) return;
    const p = this.process, mem = p.memory, templ = image.m.sections.filter(s => s.type === S.THREAD_LOCAL_REGULAR || s.type === S.THREAD_LOCAL_ZEROFILL);
    const start = Math.min(...templ.map(s => s.addr)), end = Math.max(...templ.map(s => s.addr + s.size));
    const tlv = { image, start: start + image.slide, size: templ.length ? end - start : 0, regular: templ.filter(s => s.type === S.THREAD_LOCAL_REGULAR).map(s => ({ at: s.addr - start, from: s.addr + image.slide, size: s.size })), key: this.allocTlvKey() };
    image.tlv = tlv; this.tlvKeys.set(tlv.key, tlv);
    const getter = p.hostEntry('tlv_get_addr', (proc, cpu) => this.tlvGetAddr(Number(cpu.x[0])));
    for (const s of tlvSect) for (let d = s.addr + image.slide; d < s.addr + image.slide + s.size; d += 24) { mem.write64(d, BigInt(getter)); mem.write64(d + 8, BigInt(tlv.key)); }
  }
  allocTlvKey() { this.nextTlvKey ??= 0x200; return this.nextTlvKey++; }   // TSD slots 0x200.. (the pthread keys of the images' thread-local variables)
  tlvGetAddr(descriptor) {
    const p = this.process, mem = p.memory, key = Number(mem.read64(descriptor + 8)), offset = Number(mem.read64(descriptor + 16)), tsd = p.threads.current.tp;
    let block = mem.readPtr(tsd + 8 * key);
    if (!block) {
      const tlv = this.tlvKeys.get(key); if (!tlv) throw new APKError(`tlv_get_addr: descriptor 0x${descriptor.toString(16)} has key ${key}, which no image registered`, { kind: 'macho-tlv' });
      block = p.malloc(Math.max(16, tlv.size)); mem.fill(block, 0, Math.max(16, tlv.size));
      for (const r of tlv.regular) mem.copyIn(block + r.at, mem.bytes(r.from, r.size).slice());
      mem.writePtr(tsd + 8 * key, block);
    }
    return block + offset;
  }
  // ---- initializers and terminators
  initializerAddresses(image) {
    const mem = this.process.memory, out = [];
    for (const s of image.m.sections) {
      if (s.type === S.MOD_INIT_FUNC_POINTERS) for (let a = s.addr + image.slide; a < s.addr + image.slide + s.size; a += 8) out.push(mem.readPtr(a));
      else if (s.type === S.INIT_FUNC_OFFSETS) for (let a = s.addr + image.slide; a < s.addr + image.slide + s.size; a += 4) out.push(image.base + mem.readU32(a));
    }
    return out;
  }
  /** Runs the initializers of `root`'s dependencies bottom-up, then its own (dyld's order). `args`: argc, argv, envp, apple, programVars. */
  runInitializers(root, args = this.initArgs ?? []) {
    const visit = image => {
      if (image.initialized || image.initializing) return; image.initializing = true;
      for (const d of image.deps) if (d.image && d.kind !== 'upward') visit(d.image);
      this.objcInit(image);
      for (const fn of this.initializerAddresses(image)) { if (this.verbose) this.log(`dyld: ${image.shortName}: initializer ${this.process.describe(fn)}`); this.process.call(fn, args); }
      image.initialized = true; image.initializing = false;
    };
    visit(root);
    for (const d of root.deps) if (d.image && d.kind === 'upward') visit(d.image);
  }
  runTerminators() {
    for (const image of [...this.images].reverse()) for (const s of image.m.sections) if (s.type === S.MOD_TERM_FUNC_POINTERS && image.initialized)
      for (let a = s.addr + image.slide + s.size - 8; a >= s.addr + image.slide; a -= 8) this.process.call(this.process.memory.readPtr(a), []);
  }
  notifyAdded(image) {
    for (const cb of this.addImageCallbacks) this.process.call(cb, [image.base, image.slide]);
    this.objcMapped([image]);
  }
  objcMapped(images) { const cb = this.objcCallbacks; if (!cb?.mapped || !images.length) return; cb.mapped(images); }
  objcInit(image) { const cb = this.objcCallbacks; if (cb?.init) cb.init(image); }
  // ---- queries
  imageAt(address) { return this.images.find(i => address >= i.start && address < i.end) ?? null; }
  symbols(image) {
    if (!image.sorted) {
      const list = []; for (const s of readSymbols(image.m)) if ((s.type & 0x0e) === 0x0e && !(s.type & 0xe0) && s.name) if (typeof s.value === 'number') list.push({ name: s.name, address: s.value + image.slide });
      // a served image strips local symbols (strip -x) into a sidecar next to the file (tools/build-served-image.mjs): "<vmaddr hex> <name>" per line, read
      // only here, when an address is named (fault reports, backtraces), never to run
      const sidecar = image.path + '.symbols';
      if (this.exists(sidecar)) { const bytes = this.vfs(sidecar); if (bytes) { for (const line of new TextDecoder().decode(bytes).split('\n')) { const sp = line.indexOf(' '); if (sp > 0) list.push({ name: line.slice(sp + 1), address: parseInt(line.slice(0, sp), 16) + image.slide }); } this.release(sidecar); } }
      list.sort((a, b) => a.address - b.address); image.sorted = list;
    }
    return image.sorted;
  }
  symbolAt(image, address) { const list = this.symbols(image); let lo = 0, hi = list.length - 1, best = null; while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid].address <= address) { best = list[mid]; lo = mid + 1; } else hi = mid - 1; } return best; }
  section(image, segname, sectname) { const s = image.m.sections.find(x => x.segname === segname && x.name === sectname); return s ? { address: s.addr + image.slide, size: s.size } : null; }
  imageByHeader(mh) { return this.images.find(i => i.base === mh) ?? null; }
  /** The per-library summary of imports nobody provides: [{ library, count, symbols, requesters }]. */
  unresolvedSummary() {
    const by = new Map();
    for (const u of this.process.unresolved) { const e = by.get(u.library) ?? by.set(u.library, { library: u.library, symbols: [], requesters: new Set() }).get(u.library); e.symbols.push(u.name); for (const r of u.requesters) e.requesters.add(r); }
    return [...by.values()].map(e => ({ ...e, count: e.symbols.length, requesters: [...e.requesters] })).sort((a, b) => b.count - a.count);
  }
}
