// The dyld API libobjc, the Swift runtime and apps call (libdyld, re-exported by libSystem), answered from the loader's real image list (macho/dyld.js).
// There is no shared cache: every image is mapped from its own file. What is not answered here fails by name.
import { APKError } from '../engine/apk-error.js?b=af9a79b5239938f08656c7e42bc5ab0be2280a87';
import { n, s32, u32 } from '../libsystem/libc.js?b=af9a79b5239938f08656c7e42bc5ab0be2280a87';

const RTLD_NEXT = -1n, RTLD_DEFAULT = -2n, RTLD_SELF = -3n, RTLD_MAIN_ONLY = -5n;
import { VERSION_SETS } from '../libsystem/version-sets.js?b=af9a79b5239938f08656c7e42bc5ab0be2280a87';   // dyld's version sets -> iOS versions (AvailabilityVersions DSL, generated)
const parseVersion = s => { const [a = 0, b = 0, c = 0] = String(s).split('.').map(Number); return (a << 16) | (b << 8) | c; };

/** The loader's selector table (../objc/README.md): `uniqueSelrefs` false leaves every image's selector references to libobjc's own pass in _read_images
 *  (which registers each through the same table); for A/B checks of the runtime's behaviour with and without the loader's uniquing. */
export const objcTuning = { uniqueSelrefs: true };
const d0Hook = (ctx, fn) => { (ctx.onImagesChanged ??= []).push(fn); };
export function addDyldApi(lib, data, ctx) {
  const d = p => p.dyld;
  const nameOf = (p, image) => { image.namePtr ??= p.allocString(image.path); return image.namePtr; };
  lib._dyld_image_count = p => d(p).images.length;
  lib._dyld_get_image_header = (p, c) => d(p).images[u32(c, 0)]?.base ?? 0;
  lib._dyld_get_image_vmaddr_slide = (p, c) => BigInt.asUintN(64, BigInt(d(p).images[u32(c, 0)]?.slide ?? 0));
  lib._dyld_get_image_name = (p, c) => { const img = d(p).images[u32(c, 0)]; return img ? nameOf(p, img) : 0; };
  lib._dyld_get_image_slide = (p, c) => BigInt.asUintN(64, BigInt(d(p).imageByHeader(n(c, 0))?.slide ?? 0));
  lib._dyld_get_prog_image_header = p => d(p).main.base;
  lib._dyld_get_image_uuid = (p, c) => { const img = d(p).imageByHeader(n(c, 0)); if (!img?.m.uuid) return 0; const b = new Uint8Array(16); for (let i = 0; i < 16; i++) b[i] = parseInt(img.m.uuid.slice(2 * i, 2 * i + 2), 16); p.memory.copyIn(n(c, 1), b); return 1; };
  lib._dyld_register_func_for_add_image = (p, c) => { const fn = n(c, 0); d(p).addImageCallbacks.push(fn); for (const img of [...d(p).images]) p.call(fn, [img.base, img.slide]); };
  lib._dyld_register_func_for_remove_image = (p, c) => { d(p).removeImageCallbacks.push(n(c, 0)); };
  lib.dyld_image_header_containing_address = (p, c) => d(p).imageAt(n(c, 0))?.base ?? 0;
  lib.dyld_image_path_containing_address = (p, c) => { const img = d(p).imageAt(n(c, 0)); return img ? nameOf(p, img) : 0; };
  lib._dyld_is_memory_immutable = (p, c) => { const at = n(c, 0), len = n(c, 1), img = d(p).imageAt(at); if (!img) return 0; const seg = img.segments.find(s => at >= s.address && at + len <= s.address + s.vmsize); return seg && !(seg.initprot & 2) ? 1 : 0; };
  lib._dyld_get_shared_cache_range = (p, c) => { if (n(c, 0)) p.memory.write64(n(c, 0), 0n); return 0; };   // there is no shared cache
  lib._dyld_get_shared_cache_uuid = () => 0;
  lib._dyld_shared_cache_contains_path = () => 0;
  lib.dyld_shared_cache_some_image_overridden = () => 0;
  lib._dyld_find_unwind_sections = (p, c) => {
    const img = d(p).imageAt(n(c, 0)), out = n(c, 1); if (!img) return 0;
    const eh = d(p).section(img, '__TEXT', '__eh_frame'), cu = d(p).section(img, '__TEXT', '__unwind_info'), mem = p.memory;
    mem.writePtr(out, img.base); mem.writePtr(out + 8, eh?.address ?? 0); mem.writePtr(out + 16, eh?.size ?? 0); mem.writePtr(out + 24, cu?.address ?? 0); mem.writePtr(out + 32, cu?.size ?? 0);
    return 1;
  };
  // ---- sections (getsect.h): the section_64 records are in the mapped header (the load commands are part of __TEXT)
  const sectRecord = (p, mh, seg, sect) => { const img = d(p).imageByHeader(mh); if (!img) return null; const s = img.m.sections.find(x => x.segname === seg && x.name === sect); return s ? { img, s } : null; };
  lib.getsectiondata = (p, c) => { const r = sectRecord(p, n(c, 0), p.readString(n(c, 1)), p.readString(n(c, 2))); if (!r) { p.memory.writePtr(n(c, 3), 0); return 0; } p.memory.writePtr(n(c, 3), r.s.size); return r.s.addr + r.img.slide; };
  lib.getsectbynamefromheader_64 = lib.getsectbynamefromheaderwithswap_64 = (p, c) => { const r = sectRecord(p, n(c, 0), p.readString(n(c, 1)), p.readString(n(c, 2))); return r ? r.img.base + r.s.headerOffset : 0; };
  lib.getsegmentdata = (p, c) => { const img = d(p).imageByHeader(n(c, 0)), name = p.readString(n(c, 1)), seg = img?.m.segments.find(s => s.name === name); if (!seg) { p.memory.writePtr(n(c, 2), 0); return 0; } p.memory.writePtr(n(c, 2), seg.vmsize); return seg.vmaddr + img.slide; };
  lib.getsegbynamefromheader_64 = (p, c) => { const img = d(p).imageByHeader(n(c, 0)), name = p.readString(n(c, 1)), seg = img?.m.segments.find(s => s.name === name); return seg ? img.base + seg.headerOffset : 0; };
  lib.getsectdatafromheader_64 = (p, c) => { const r = sectRecord(p, n(c, 0), p.readString(n(c, 1)), p.readString(n(c, 2))); if (!r) { p.memory.writePtr(n(c, 3), 0); return 0; } p.memory.writePtr(n(c, 3), r.s.size); return r.s.addr; };   // unslid, as the original
  // ---- dyld_all_image_infos (mach-o/dyld_images.h, version 17, 368 bytes; layout measured on macOS 27.2), as task_info(TASK_DYLD_INFO) hands it to crash
  // reporters: infoArray (load address, path, modification date 0) of every image in load order, the main executable first; uuidArray of the images
  // outside the system image (on a device: outside the shared cache); the structure's own address; libSystemInitialized; dyldVersion and dyldPath; no
  // shared cache (base, slide and UUID 0) and no dyld image (dyldImageLoadAddress 0: the lab's loader is not a Mach-O image). Kept at one address and
  // rewritten whenever an image is added, as dyld keeps it current.
  lib._dyld_debugger_notification = () => {};   // what infoArray's notification points to (a debugger's breakpoint in dyld; called by nobody else)
  const allInfos = ctx.dyldAllImageInfos = p => {
    const dy = d(p), mem = p.memory, imgs = dy.images, st = ctx.allImageInfosState ??= { at: 0, cap: 0, strings: new Map() };
    const bundle = dy.main ? dy.main.path.slice(0, dy.main.path.lastIndexOf('/')) : null, own = imgs.filter(i => bundle && i.path.startsWith(bundle + '/'));
    const need = 368 + 24 * imgs.length + 24 * own.length;
    if (need > st.cap) { st.cap = need * 2; st.at = p.malloc(st.cap); }
    const at = st.at, infos = at + 368, uuids = infos + 24 * imgs.length, str = text => { if (!st.strings.has(text)) st.strings.set(text, p.allocString(text)); return st.strings.get(text); };
    mem.fill(at, 0, need);
    mem.writeU32(at, 17); mem.writeU32(at + 4, imgs.length); mem.writePtr(at + 8, infos);
    mem.writePtr(at + 16, dy.lookupIn({ hle: dy.hle.get('/usr/lib/libSystem.B.dylib') }, '__dyld_debugger_notification') ?? 0);
    mem.setByte(at + 25, 1);   // libSystemInitialized
    mem.writePtr(at + 48, str('dyld (iOS Browser Lab loader)')); mem.write64(at + 88, BigInt(own.length)); mem.writePtr(at + 96, uuids); mem.writePtr(at + 104, at);
    mem.write64(at + 112, BigInt(Math.min(imgs.length, ctx.initialImageCount ??= imgs.length))); mem.write64(at + 184, (BigInt(Math.floor(p.now() * 1e6)) * 3n) / 125n);
    mem.writePtr(at + 192, str('/usr/lib/dyld')); mem.writeU32(at + 320, dy.main?.m?.build?.platform ?? 2);
    imgs.forEach((img, i) => { mem.writePtr(infos + 24 * i, img.base); mem.writePtr(infos + 24 * i + 8, nameOf(p, img)); });
    own.forEach((img, i) => { mem.writePtr(uuids + 24 * i, img.base); if (img.m.uuid) mem.copyIn(uuids + 24 * i + 8, Uint8Array.from(img.m.uuid.match(/../g).map(h => parseInt(h, 16)))); });
    return at;
  };
  d0Hook(ctx, () => { if (ctx.allImageInfosState?.at && ctx.allImageInfosProcess) allInfos(ctx.allImageInfosProcess); });
  // ---- dladdr / dlopen / dlsym
  const handles = ctx.dlHandles = new Map(); let dlError = null;
  const handleOf = (p, image) => { for (const [h, img] of handles) if (img === image) return h; const h = p.malloc(16); handles.set(h, image); return h; };
  lib.dladdr = (p, c) => {
    const at = n(c, 0), info = n(c, 1), mem = p.memory, img = d(p).imageAt(at); if (!img) return 0;
    const sym = d(p).symbolAt(img, at);
    mem.writePtr(info, nameOf(p, img)); mem.writePtr(info + 8, img.base);
    if (sym) { sym.namePtr ??= p.allocString(sym.name.startsWith('_') ? sym.name.slice(1) : sym.name); mem.writePtr(info + 16, sym.namePtr); mem.writePtr(info + 24, sym.address); } else { mem.writePtr(info + 16, 0); mem.writePtr(info + 24, 0); }
    return 1;
  };
  lib.dlopen = (p, c) => {
    if (!n(c, 0)) return handleOf(p, d(p).main);
    const path = p.readString(n(c, 0)), caller = d(p).imageAt(Number(c.x[30])) ?? d(p).main;
    try { const img = d(p).dlopen(path, caller); if (!img) { dlError = `dlopen(${path}, ${s32(c, 1)}): image not found`; return 0; } if (img.lookup) { ctx.hleHandles ??= new Map(); if (!ctx.hleHandles.has(img)) ctx.hleHandles.set(img, p.malloc(16)); handles.set(ctx.hleHandles.get(img), img); return ctx.hleHandles.get(img); } return handleOf(p, img); }
    catch (error) { if (error.details?.kind?.startsWith?.('macho') || error.details?.kind?.startsWith?.('dyld')) { dlError = `dlopen(${path}): ${error.message}`; return 0; } throw error; }
  };
  lib.dlopen_preflight = (p, c) => d(p).resolveInstallName(p.readString(n(c, 0)), d(p).main, []) ? 1 : 0;
  lib.dlclose = () => 0;   // images stay mapped (dyld never unloads an image with Objective-C or Swift metadata either)
  lib.dlerror = p => { if (!dlError) return 0; const s = p.allocString(dlError); dlError = null; return s; };
  lib.dlsym = (p, c) => {
    const h = BigInt.asIntN(64, c.x[0]), name = '_' + p.readString(n(c, 1)), dy = d(p);
    let v = null;
    if (h === RTLD_DEFAULT) v = dy.flatLookup(name)?.value ?? null;
    else if (h === RTLD_MAIN_ONLY) v = dy.lookupIn(dy.main, name);
    else if (h === RTLD_SELF || h === RTLD_NEXT) { const caller = dy.imageAt(Number(c.x[30])); if (h === RTLD_SELF) v = caller ? dy.lookupIn(caller, name) : null; if (v === null) { const after = caller ? dy.images.slice(dy.images.indexOf(caller) + 1) : dy.images; for (const img of after) { v = dy.lookupIn(img, name); if (v !== null) break; } } }
    else { const img = handles.get(Number(c.x[0])); if (!img) throw new APKError(`dlsym with handle 0x${c.x[0].toString(16)}, which dlopen did not return`, { kind: 'dyld-dlsym' }); v = img.lookup ? img.lookup(name) : dy.lookupIn(img, name); if (v === null && !img.lookup) for (const dep of img.deps) { v = dy.lookupIn(dep, name); if (v !== null) break; } }
    if (v === null) { dlError = `dlsym(${h}, ${name.slice(1)}): symbol not found`; return 0; }
    return v;
  };
  lib.dyld_stub_binder = (p, c) => { throw new APKError(`dyld_stub_binder reached from ${p.describe(Number(c.x[30]) - 4)}: the loader binds every lazy pointer at load, so a stub helper ran with a pointer it did not bind`, { kind: 'dyld-lazy' }); };
  // ---- platform and versions (from the main executable's LC_BUILD_VERSION)
  const build = p => d(p).main.m.build ?? { platform: 2, minos: '0', sdk: '0' };
  lib.dyld_get_active_platform = p => build(p).platform;
  lib.dyld_get_base_platform = (p, c) => ({ 7: 2, 8: 3, 9: 4, 6: 2, 12: 11 }[u32(c, 0)] ?? u32(c, 0));
  lib.dyld_is_simulator_platform = (p, c) => [7, 8, 9, 12].includes(u32(c, 0)) ? 1 : 0;
  lib.dyld_get_program_sdk_version = p => parseVersion(build(p).sdk);
  lib.dyld_get_program_min_os_version = p => parseVersion(build(p).minos);
  lib.dyld_get_sdk_version = (p, c) => parseVersion(d(p).imageByHeader(n(c, 0))?.m.build?.sdk ?? 0);
  lib.dyld_get_min_os_version = (p, c) => parseVersion(d(p).imageByHeader(n(c, 0))?.m.build?.minos ?? 0);
  // dyld's *_at_least (DyldAPIs.cpp, dyld-1378): a version set (platform 0xffffffff) is compared through the version-set table (libsystem/version-sets.js);
  // a set the table does not have stops by name (dyld would compare it with the next set it knows, or answer false past its last one). The program forms
  // take a platform version for the program's platform or its base platform; the image forms compare base platforms.
  const basePlatform = pl => ({ 7: 2, 8: 3, 9: 4, 6: 2, 12: 11 }[pl] ?? pl);
  const lastSet = [...VERSION_SETS.keys()].at(-1);
  const atLeast = (p, packed, image, field, program) => {
    const platform = Number(packed & 0xffffffffn), version = Number((packed >> 32n) & 0xffffffffn), b = image.m.build ?? { platform: 2, sdk: '0', minos: '0' };
    let want;
    if (platform === 0xffffffff) {
      want = VERSION_SETS.get(version);
      if (want === undefined) throw new APKError(`dyld version set 0x${version.toString(16).padStart(8, '0')} is not in the lab's table (libsystem/version-sets.js: the sets up to 0x${lastSet.toString(16).padStart(8, '0')}, iOS ${VERSION_SETS.get(lastSet) >> 16}.${(VERSION_SETS.get(lastSet) >> 8) & 0xff})`, { kind: 'dyld-version' });
    } else {
      if (program ? (platform !== b.platform && platform !== basePlatform(b.platform)) : basePlatform(platform) !== basePlatform(b.platform)) return 0;
      want = version;
    }
    return parseVersion(b[field]) >= want ? 1 : 0;
  };
  lib.dyld_program_sdk_at_least = (p, c) => atLeast(p, c.x[0], d(p).main, 'sdk', true);
  lib.dyld_program_minos_at_least = (p, c) => atLeast(p, c.x[0], d(p).main, 'minos', true);
  lib.dyld_sdk_at_least = (p, c) => atLeast(p, c.x[1], d(p).imageByHeader(n(c, 0)) ?? d(p).main, 'sdk', false);
  lib.dyld_minos_at_least = (p, c) => atLeast(p, c.x[1], d(p).imageByHeader(n(c, 0)) ?? d(p).main, 'minos', false);
  lib.dyld_get_program_sdk_watch_os_version = lib.dyld_get_program_min_watch_os_version = () => 0;
  lib._dyld_launch_mode = () => 0;
  lib._dyld_has_fix_for_radar = () => 0;
  // ---- Objective-C runtime registration (libobjc's _objc_init): dyld_priv.h's callbacks. "mapped" gets the images that have an objc image info section
  // (__objc_imageinfo), at registration and on each later load; "init" runs for such an image when its initializers would. v1 passes paths and headers;
  // v2-v4 pass _dyld_objc_notify_mapped_info { mh, path, sectionLocationMetadata (NULL: the lab has no precomputed locations), flags } (32 bytes); v3/v4 add
  // a "mark image mutable" block (a global block whose invoke does nothing: the lab does not write-protect __DATA_CONST).
  const hasObjc = img => img.m.sections.some(s => s.name === '__objc_imageinfo');
  const infoOf = (p, img) => { if (img.objcInfo) return img.objcInfo; const i = p.malloc(32); p.memory.fill(i, 0, 32); p.memory.writePtr(i, img.base); p.memory.writePtr(i + 8, nameOf(p, img)); return (img.objcInfo = i); };
  const markMutableBlock = p => {
    if (ctx.markMutable) return ctx.markMutable;
    const b = p.malloc(32), desc = p.malloc(16), mem = p.memory;
    mem.writePtr(b, p.dyld.hle.get('/usr/lib/libSystem.B.dylib').lookup('__NSConcreteGlobalBlock')); mem.writeU32(b + 8, 1 << 28); mem.writeU32(b + 12, 0);
    mem.writePtr(b + 16, p.hostEntry('dyld:mark_image_mutable', () => {})); mem.write64(desc, 0n); mem.write64(desc + 8, 32n); mem.writePtr(b + 24, desc);
    return (ctx.markMutable = b);
  };
  // ---- the process's selector table (macho adaptation; the role of dyld's prebuilt selectors and the shared cache's selector table, objc4 patches/0002):
  // every image's __objc_selrefs are uniqued here when the image is mapped, before libobjc sees it, and libobjc registers every other name through
  // _dyld_lab_register_selector, so there is one table. A selector is the address of its name's first copy (an image's __objc_methname string, or a
  // copy the table made); each later reference to the same name is rewritten to it. libobjc then skips its own pass over those images' references.
  const selectors = ctx.selectors ??= new Map();
  const cstrAt = (p, at) => { const m = p.memory, b = m.bytes(at, Math.min(4096, m.size - (at - m.base))); let k = b.indexOf(0); if (k < 0) k = b.length; return String.fromCharCode.apply(null, b.subarray(0, k)); };   // selector names are ASCII
  const uniqueSelrefs = (p, img) => {
    if (img.selrefsUniqued !== undefined) return;
    const mem = p.memory, sects = img.m.sections.filter(x => x.name === '__objc_selrefs');
    // every slot must hold a name inside the guest memory; otherwise the image is left to libobjc's own pass (which reports a bad reference where it reads it)
    for (const sect of sects) for (let at = sect.addr + img.slide, end = at + sect.size; at + 8 <= end; at += 8) {
      const ptr = mem.readPtr(at);
      if (ptr && !mem.contains(ptr, 1)) { img.selrefsUniqued = false; d(p).events.push(`${img.shortName}: a selector reference at 0x${at.toString(16)} points outside the memory (0x${ptr.toString(16)}): its selectors are left to libobjc`); return; }
    }
    img.selrefsUniqued = true;
    for (const sect of sects) {
      for (let at = sect.addr + img.slide, end = at + sect.size; at + 8 <= end; at += 8) {
        const ptr = mem.readPtr(at); if (!ptr) continue;
        const name = cstrAt(p, ptr), sel = selectors.get(name);
        if (sel === undefined) selectors.set(name, ptr); else if (sel !== ptr) mem.writePtr(at, sel);
      }
    }
  };
  lib._dyld_get_objc_selector = (p, c) => (n(c, 0) ? selectors.get(cstrAt(p, n(c, 0))) ?? 0 : 0);
  lib._dyld_lab_register_selector = (p, c) => {
    const at = n(c, 0); if (!at) return 0; const name = cstrAt(p, at); let sel = selectors.get(name);
    if (sel === undefined) { sel = (c.x[1] & 1n) && !d(p).imageAt(at) ? p.allocString(name) : at; selectors.set(name, sel); }   // copied unless it is an image's own string (strdupIfMutable)
    return sel;
  };
  lib._dyld_lab_selrefs_uniqued = (p, c) => (d(p).imageByHeader(n(c, 0))?.selrefsUniqued ? 1 : 0);
  const objc = (p, version, mapped, init, unmapped) => {
    const dy = d(p);
    dy.objcCallbacks = {
      version, unmapped,
      mapped: images => {
        images = images.filter(hasObjc); if (!images.length) return;
        if (objcTuning.uniqueSelrefs) for (const img of images) uniqueSelrefs(p, img);
        const count = images.length;
        if (version <= 1) { const paths = p.malloc(8 * count), mhs = p.malloc(8 * count); images.forEach((img, i) => { p.memory.writePtr(paths + 8 * i, nameOf(p, img)); p.memory.writePtr(mhs + 8 * i, img.base); }); p.call(mapped, [count, paths, mhs]); return; }
        const infos = p.malloc(32 * count); images.forEach((img, i) => p.memory.copyIn(infos + 32 * i, p.memory.bytes(infoOf(p, img), 32).slice()));
        p.call(mapped, version >= 3 ? [count, infos, markMutableBlock(p)] : [count, infos]);
      },
      init: img => { if (!init || img.objcInitialized || !hasObjc(img)) return; img.objcInitialized = true; p.call(init, version <= 1 ? [nameOf(p, img), img.base] : [infoOf(p, img)]); },
    };
    dy.at?.('objc setup', `${dy.images.length} images (_dyld_objc_register_callbacks)`); dy.objcCallbacks.mapped([...dy.images]);
    for (const img of dy.images) if (img.initialized || img.initializing) dy.objcCallbacks.init(img);
  };
  lib._dyld_objc_notify_register = (p, c) => objc(p, 1, n(c, 0), n(c, 1), n(c, 2));
  lib._dyld_objc_register_callbacks = (p, c) => {
    const cb = n(c, 0), mem = p.memory, version = Number(mem.read64(cb));
    if (version < 1 || version > 4) throw new APKError(`_dyld_objc_register_callbacks version ${version} is not known (the lab implements 1-4 of dyld_priv.h)`, { kind: 'dyld-objc' });
    objc(p, version, mem.readPtr(cb + 8), mem.readPtr(cb + 16), mem.readPtr(cb + 24));
  };
  // _dyld_lookup_section_info(mh, locationInfo, kind): the section of that kind in the image, { buffer, size } in X0:X1; { NULL, 0 } when the image lacks it; { NULL, -1 } for an unknown kind
  const KINDS = ['__TEXT,__swift5_protos', '__TEXT,__swift5_proto', '__TEXT,__swift5_types', '__TEXT,__swift5_replace', '__TEXT,__swift5_replac2', '__TEXT,__swift5_acfuncs',
    'D,__objc_imageinfo', 'D,__objc_selrefs', 'D,__objc_msgrefs', 'D,__objc_classrefs', 'D,__objc_superrefs', 'D,__objc_protorefs', 'D,__objc_classlist', 'D,__objc_nlclslist', 'D,__objc_stublist', 'D,__objc_catlist', 'D,__objc_catlist2', 'D,__objc_nlcatlist', 'D,__objc_protolist', 'D,__objc_fork_ok', 'D,__objc_rawisa'];
  lib._dyld_lookup_section_info = (p, c) => {
    const img = d(p).imageByHeader(n(c, 0)), kind = KINDS[u32(c, 2)];
    if (!kind) return { pair: [0, BigInt.asUintN(64, -1n)] };
    const [seg, sect] = kind.split(','), s = img?.m.sections.find(x => x.name === sect && (seg === 'D' ? /^__DATA/.test(x.segname) || x.segname === '__OBJC_RO' || x.segname === '__AUTH_CONST' || x.segname === '__AUTH' : x.segname === seg));
    return s ? { pair: [s.addr + img.slide, s.size] } : { pair: [0, 0] };
  };
  lib._dyld_get_dlopen_image_header = (p, c) => { const h = BigInt.asIntN(64, c.x[0]); const img = ctx.dlHandles.get(Number(c.x[0])); return img && !img.lookup ? img.base : h === RTLD_MAIN_ONLY ? d(p).main.base : 0; };
  // ---- crt: the program's arguments and its executable
  lib._NSGetArgc = () => ctx.argcPtr; lib._NSGetArgv = () => ctx.argvPtr; lib._NSGetEnviron = p => { ctx.environPtr ??= (() => { const v = p.malloc(8); p.memory.writePtr(v, ctx.environ(p)); return v; })(); return ctx.environPtr; };
  // NXArgc / NXArgv: the variables _NSGetArgc and _NSGetArgv point at (&NXArgc == _NSGetArgc(), measured on macOS and the iOS Simulator: tests/src/libsystem-data-apps.c)
  data.NXArgc = () => ctx.argcPtr; data.NXArgv = () => ctx.argvPtr;
  lib._NSGetProgname = () => ctx.prognamePtr;
  lib._NSGetMachExecuteHeader = p => d(p).main.base;
  lib._NSGetExecutablePath = (p, c) => { const path = new TextEncoder().encode(d(p).main.path), room = p.memory.readU32(n(c, 1)); if (room < path.length + 1) { p.memory.writeU32(n(c, 1), path.length + 1); return BigInt.asUintN(64, -1n); } p.memory.copyIn(n(c, 0), path); p.memory.setByte(n(c, 0) + path.length, 0); return 0; };
  lib.getprogname = () => ctx.prognameStr;
  lib.setprogname = () => {};
  data.__progname = p => { const v = p.malloc(8); p.memory.writePtr(v, ctx.prognameStr); return v; };
}
