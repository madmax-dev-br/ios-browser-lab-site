// The system image as the Worker sees it: a static directory (runtime/system-image/<install path>) with a generated manifest { files: { path: { size, sha256, installName,
// gzSize?, brSize?, onDemand?, symbols? } }, release: {...} }.
// A file is fetched only when the loader needs it (ensure(): the dependency walk of the app, before dyld runs; the walk fetches the libraries of one level at once),
// with progress, checked against its sha256 and kept in the Cache API under a key made of the hash, so a second run (or another page of the same origin) reads it
// from disk and the network sees nothing. Nothing leaves the page's origin.
// Compressed forms (a static host that cannot send Content-Encoding, such as GitHub Pages): where the manifest lists `<file>.br` (brSize) and this browser's
// DecompressionStream offers 'brotli', that is fetched; else `<file>.gz` (gzSize) through DecompressionStream('gzip'), or through the page's own inflate where
// DecompressionStream is missing; else the file itself. Every path ends at the same check of size and sha256 of the uncompressed bytes, so the loader receives the
// same bytes whichever path ran (stats.fetched says which). A compressed form that is absent or broken falls back to the file itself, said in the trace.
// dyld and ICU also ask for bytes synchronously (vfs): bytes() answers from what was fetched, and for a file the walk could not know (an ICU item a locale needs, a
// dlopen of a path chosen at run time, a symbol sidecar when an address is named) uses a synchronous XMLHttpRequest, which a Worker may use, decoded and checked
// in-line (sync-codec.mjs); that is recorded in stats.syncFetches, written to the Cache API, and the on-demand files a run read are fetched from the cache
// before the next run starts (a warm run asks the network for nothing).
import { selectArm64 } from './runtime/macho/macho.js?b=e3e720d8ce744c9e377702bdac66e7b6678487fd';
import { gunzip, sha256Hex } from './sync-codec.mjs?b=e3e720d8ce744c9e377702bdac66e7b6678487fd';

const CACHE_NAME = 'ios-lab-system-image-v1';
const LC_LOAD_DYLIB = 0xc, LC_ID_DYLIB = 0xd, LC_RPATH = 0x8000001c, DEP_KINDS = { 0xc: 'load', 0x80000018: 'weak', 0x8000001f: 'reexport', 0x80000023: 'upward', 0x20: 'lazy' };
const text = new TextDecoder();

/** The load commands the dependency walk needs (dependent libraries, rpaths, install name) of the arm64 slice of a Mach-O file. No segments are mapped, nothing is fixed up. */
export function readDependencies(bytes) {
  const { bytes: thin } = selectArm64(bytes), dv = new DataView(thin.buffer, thin.byteOffset, thin.byteLength);
  const out = { installName: null, dylibs: [], rpaths: [] }, ncmds = dv.getUint32(16, true), cstr = (at, end) => { let e = at; while (e < end && thin[e] !== 0) e++; return text.decode(thin.subarray(at, e)); };
  for (let i = 0, o = 32; i < ncmds; i++) {
    const cmd = dv.getUint32(o, true), size = dv.getUint32(o + 4, true);
    if (DEP_KINDS[cmd]) out.dylibs.push({ name: cstr(o + dv.getUint32(o + 8, true), o + size), kind: DEP_KINDS[cmd] });
    else if (cmd === LC_ID_DYLIB) out.installName = cstr(o + dv.getUint32(o + 8, true), o + size);
    else if (cmd === LC_RPATH) out.rpaths.push(cstr(o + dv.getUint32(o + 8, true), o + size));
    o += size;
  }
  void LC_LOAD_DYLIB; return out;
}

/** Why a manifest serves only the release configuration (null when it serves both): `served.configuration` or a shared entry the release overlay replaces marked notPublished. */
export function releaseOnly(manifest) {
  if (/release only/i.test(manifest?.served?.configuration ?? '')) return manifest.served.configuration;
  const p = Object.entries(manifest?.files ?? {}).find(([, e]) => e?.notPublished)?.[0];
  return p ? `${p} is not published` : null;
}
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const canDecompress = (format) => { try { new DecompressionStream(format); return true; } catch { return false; } };
const isGzip = (b) => b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;

/** Reads a stream into exactly `size` bytes (null: whatever length), counting each chunk with `count`. */
async function collect(stream, size, what) {
  const reader = stream.getReader(), chunks = []; let out = size === null ? null : new Uint8Array(size), received = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    if (out) { if (received + value.length > size) throw new Error(`${what} is larger than the manifest says (${size} bytes)`); out.set(value, received); } else chunks.push(value);
    received += value.length;
  }
  if (!out) { out = new Uint8Array(received); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; } }
  else if (received !== size) throw new Error(`${what}: ${received} bytes, the manifest says ${size}`);
  return out;
}

export class SystemImage {
  /**
   * `base`: URL of the system-image directory (ending in /). `onProgress({ path, received, total, files, done })` while files stream in (bytes as transferred).
   * `encodings`: which compressed forms may be used ({ br, gz } booleans; default: what the manifest lists), `nativeDecompression: false` forces the page's own inflate.
   */
  constructor(base, { onProgress = () => {}, onEvent = () => {}, encodings = { br: true, gz: true }, nativeDecompression = true } = {}) {
    this.base = base; this.onProgress = onProgress; this.onEvent = onEvent;
    this.files = {}; this.dirs = new Set(); this.loaded = new Map(); this.sidecars = new Map(); this.onDemandRead = new Set(); this.warmed = new Set();   // path -> Uint8Array; sidecar path -> entry
    this.native = { br: nativeDecompression && canDecompress('brotli'), gz: nativeDecompression && canDecompress('gzip') };
    this.allowed = encodings;
    this.progress = { received: 0, total: 0, files: 0, done: 0 };
    this.stats = { fetched: [], networkBytes: 0, transferBytes: 0, cacheBytes: 0, networkFiles: 0, cacheFiles: 0, syncFetches: [], cacheAvailable: true, verified: typeof crypto?.subtle?.digest === 'function', decompression: { brotli: this.native.br ? 'DecompressionStream' : 'not offered by this browser', gzip: this.native.gz ? 'DecompressionStream' : 'the page\'s own inflate (lib/inflate.js)' }, fallbacks: [] };
  }
  /** `config`: 'release' lays the manifest's release variants (the optimized SwiftUI, Combine, CoreGraphics, QuartzCore) over the shared files, 'debug' keeps the shared ones. */
  async init(config = 'debug') {
    const response = await fetch(new URL('manifest.json', this.base), { cache: 'no-cache' });   // revalidated (a 304 on a warm run)
    if (!response.ok) throw new Error(`the system image manifest ${new URL('manifest.json', this.base).pathname} answered ${response.status}: run tools/sync-binary-engine.sh`);
    const manifest = await response.json(); this.files = manifest.files; this.releaseBase = new URL('../system-image-release/', this.base).href; this.served = manifest.served ?? null;
    // a site that serves only the release image (its debug variants are `notPublished`): a debug run is a release run, said by name, never a fetch of an absent file
    const only = releaseOnly(manifest);
    if (config !== 'release' && only) { this.configForced = `the ${config} SwiftUI image is not served here (${only}): running the release image`; this.onEvent(`system image: ${this.configForced}`); config = 'release'; }
    this.config = config;
    if (config === 'release') for (const [p, e] of Object.entries(manifest.release ?? {})) { const was = this.files[p]; this.files[p] = { ...e, installName: was?.installName ?? null, variant: 'release' }; }
    for (const [path, e] of Object.entries(this.files)) {
      let d = path; while ((d = d.slice(0, d.lastIndexOf('/')))) this.dirs.add(d);
      if (e.symbols && !e.notPublished) this.sidecars.set(`${path}.symbols`, { ...e.symbols, variant: e.variant, onDemand: true, sidecar: true });   // asked for only when an address is named
      if (e.tcache && !e.notPublished && !e.link) this.sidecars.set(`${path}.tcache`, { ...e.tcache, variant: e.variant, onDemand: true, sidecar: true });   // the shipped translation cache of the image (ensureTcache)
    }
    try { this.cache = await caches.open(CACHE_NAME); } catch { this.cache = null; this.stats.cacheAvailable = false; }
  }
  #entry(path) { return this.files[path] ?? this.sidecars.get(path); }
  urlOf(path) { return new URL(path.slice(1), this.#entry(path)?.variant === 'release' ? this.releaseBase : this.base).href; }
  has(path) { return Object.hasOwn(this.files, path) || this.sidecars.has(path); }
  /** The same key for every path of one file (the manifest records links; identical bytes are NOT an alias): what dyld uses to map one image per file. */
  canon(path) { return this.files[path]?.link ?? path; }
  identity(path) { return this.canon(path); }
  isDir(path) { return this.dirs.has(path); }
  /** The loader no longer needs the bytes of `path` (macho/dyld.js release): they are dropped; a later bytes() would fetch them again, and the dependency walk has already seen them. */
  release(path) { this.loaded.delete(this.canon(path)); }
  #key(sha256) { return new Request(new URL(`.by-hash/${sha256}`, this.base).href); }
  #listKey() { return new Request(new URL(`.by-hash/on-demand-${this.config}.json`, this.base).href); }
  /** The forms of `entry` this browser can use, best first: [{ suffix, enc, size }]; the file itself is always last. */
  #plan(entry) {
    const plan = [];
    if (entry.brSize && this.allowed.br && this.native.br) plan.push({ suffix: '.br', enc: 'br', size: entry.brSize });
    if (entry.gzSize && this.allowed.gz) plan.push({ suffix: '.gz', enc: 'gz', size: entry.gzSize });
    plan.push({ suffix: '', enc: 'identity', size: entry.size });
    return plan;
  }
  #tick(path, n) { const p = this.progress; p.received += n; const now = performance.now(); if (now - (this.lastReport ?? 0) > 100) { this.lastReport = now; this.onProgress({ path, ...p }); } }
  /** One form of a file over the network: the uncompressed bytes, or null when the server answered not-found (the next form is tried). */
  async #download(path, entry, form) {
    const response = await fetch(this.urlOf(path) + form.suffix);
    if (!response.ok) { if (form.enc === 'identity') throw new Error(`fetching ${path} answered ${response.status}`); return { missing: response.status }; }
    const reader = response.body.getReader(), first = await reader.read(); let transfer = 0;
    const count = (v) => { transfer += v.length; this.#tick(path, v.length); };
    const source = new ReadableStream({
      start(c) { if (first.done) c.close(); else { count(first.value); c.enqueue(first.value); } },
      async pull(c) { const { done, value } = await reader.read(); if (done) c.close(); else { count(value); c.enqueue(value); } },
      cancel(reason) { return reader.cancel(reason); },
    });
    // a host that decodes a .gz itself (Content-Encoding: gzip on .gz files) hands over the uncompressed bytes: they are taken as they are (and checked like any other)
    const hostDecoded = form.enc === 'gz' && !first.done && !isGzip(first.value);
    let bytes, how = form.enc === 'identity' ? 'uncompressed' : hostDecoded ? 'gzip decoded by the server' : null;
    if (how) bytes = await collect(source, entry.size, path);
    else if (this.native[form.enc]) { bytes = await collect(source.pipeThrough(new DecompressionStream(form.enc === 'gz' ? 'gzip' : 'brotli')), entry.size, `${path}${form.suffix}`); how = `${form.enc === 'gz' ? 'gzip' : 'brotli'} (DecompressionStream)`; }
    else { bytes = gunzip(await collect(source, null, `${path}${form.suffix}`), entry.size); how = 'gzip (the page\'s inflate)'; }
    return { bytes, transfer, how };
  }
  /** The bytes of `path` (fetched or cached), or null when the manifest has no such file. */
  async ensure(path) {
    path = this.canon(path);
    if (this.loaded.has(path)) return this.loaded.get(path);
    if (this.pendingEnsure?.has(path)) return this.pendingEnsure.get(path);
    const entry = this.files[path]; if (!entry) return null;
    if (entry.notPublished) throw new Error(`${path} is not served by this site: ${entry.notPublished}`);
    if (this.prefetchTcache) this.ensureTcache(path);   // the system translation cache (off by default): fetched beside the image
    const job = this.#ensure(path, entry); (this.pendingEnsure ??= new Map()).set(path, job);
    try { return await job; } finally { this.pendingEnsure.delete(path); }
  }
  async #ensure(path, entry) {
    const started = performance.now(); let bytes = null, source = 'network', how = 'cache', transfer = 0;
    try { const hit = await this.cache?.match(this.#key(entry.sha256)); if (hit) { const buffer = await hit.arrayBuffer(); if (buffer.byteLength === entry.size) { bytes = new Uint8Array(buffer); source = 'cache'; } } } catch { /* the cache cannot be read: the network is used */ }
    if (!bytes) {
      const plan = this.#plan(entry); this.progress.files++; this.progress.total += plan[0].size;
      for (const form of plan) {
        try {
          const got = await this.#download(path, entry, form);
          if (got.missing) { this.stats.fallbacks.push(`${path}${form.suffix}: ${got.missing}`); this.onEvent(`system image: ${path}${form.suffix} answered ${got.missing}; trying the next form`); continue; }
          if (this.stats.verified) { const digest = hex(await crypto.subtle.digest('SHA-256', got.bytes)); if (digest !== entry.sha256) throw new Error(`sha256 ${digest} does not match the manifest (${entry.sha256})`); }
          ({ bytes, transfer, how } = got); break;
        } catch (error) {
          if (form.enc === 'identity') throw new Error(`${path}: ${error.message}`);
          this.stats.fallbacks.push(`${path}${form.suffix}: ${error.message}`); this.onEvent(`system image: ${path}${form.suffix} could not be used (${error.message}); trying the next form`);
        }
      }
      this.progress.done++;
      try { await this.cache?.put(this.#key(entry.sha256), new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })); } catch { this.stats.cacheAvailable = false; }
    }
    const ms = performance.now() - started;
    this.stats.fetched.push({ path, size: entry.size, transfer, ms, source, how });
    if (source === 'network') { this.stats.networkBytes += entry.size; this.stats.transferBytes += transfer; this.stats.networkFiles++; } else { this.stats.cacheBytes += entry.size; this.stats.cacheFiles++; }
    this.onEvent(`system image: ${path} ${(entry.size / 1048576).toFixed(2)} MiB from the ${source}${source === 'network' ? ` (${how}, ${(transfer / 1048576).toFixed(2)} MiB transferred)` : ''} in ${ms.toFixed(0)} ms`);
    this.loaded.set(path, bytes); return bytes;
  }
  /**
   * The shipped translation cache of the system image `path` (`<path>.tcache`, macho/tools/build-system-tcache.mjs; manifest `tcache`), fetched like the image
   * itself (Cache API by hash, a compressed form where listed, size and sha256 checked), or null when the image has none or it cannot be read (said in the trace:
   * the run translates without it). Only with the system translation cache on (worker.mjs: ?engine-query=systcache=1 or the setting); with `prefetchTcache`
   * set, ensure() starts it beside the image, and tcacheReady() waits for every one started.
   */
  ensureTcache(path) {
    const p = `${this.canon(path)}.tcache`, entry = this.sidecars.get(p); if (!entry) return Promise.resolve(null);
    this.tcacheJobs ??= new Map(); if (this.tcacheJobs.has(p)) return this.tcacheJobs.get(p);
    const job = this.#ensure(p, entry).catch((error) => { this.onEvent(`system image: ${p} could not be read (${error.message}); this image translates without its shipped cache`); return null; });
    this.tcacheJobs.set(p, job); return job;
  }
  /** Every shipped translation cache started so far: Map canonical image path -> bytes (the ones that could not be read are left out). */
  async tcacheReady() {
    const out = new Map(); for (const [p, job] of this.tcacheJobs ?? []) { const b = await job; this.loaded.delete(p); if (b) out.set(p.slice(0, -'.tcache'.length), b); }   // handed over, not kept here (the run copies the regions it imports)
    return out;
  }
  /** Before a run: the on-demand files (ICU items) earlier runs of this configuration read, from the Cache API only (nothing from the network). */
  async warmOnDemand() {
    if (!this.cache) return 0; let n = 0;
    try {
      const list = await (await this.cache.match(this.#listKey()))?.json() ?? [];
      await Promise.all(list.map(async (path) => { const e = this.#entry(path); if (!e || this.loaded.has(path)) return; const hit = await this.cache.match(this.#key(e.sha256)); if (!hit) return; const b = new Uint8Array(await hit.arrayBuffer()); if (b.length === e.size) { this.warmed.add(path); this.loaded.set(path, b); this.stats.cacheBytes += b.length; this.stats.cacheFiles++; n++; } }));
    } catch { /* no list yet */ }
    return n;
  }
  /** After a run: remembers the on-demand files it read, for warmOnDemand. */
  async recordOnDemand() {
    if (!this.cache || !this.onDemandRead.size) return;
    try { const was = await (await this.cache.match(this.#listKey()))?.json() ?? []; const all = [...new Set([...was, ...this.onDemandRead])]; await this.cache.put(this.#listKey(), new Response(JSON.stringify(all), { headers: { 'content-type': 'application/json' } })); } catch { /* not kept: the next run fetches them again */ }
  }
  /** Synchronous lookup for dyld's and ICU's vfs: what was fetched; else, for a file in the manifest, a synchronous XMLHttpRequest decoded and checked in-line (recorded); else null. */
  bytes(path) {
    path = this.canon(path);
    const have = this.loaded.get(path); if (have) { if (this.#entry(path)?.onDemand || this.warmed.has(path)) this.onDemandRead.add(path); return have; }
    const entry = this.#entry(path); if (!entry || entry.notPublished) return null;
    const started = performance.now(); let bytes = null, transfer = 0, how = null;
    try { this.onSyncFetch?.(path, entry.size); } catch { /* the embedder's note only */ }   // the Worker posts a heartbeat naming it: a request that never answers leaves the Worker silent here
    for (const form of this.#plan(entry).filter((f) => f.enc !== 'br')) {   // brotli has no in-line decoder here
      const request = new XMLHttpRequest(); request.open('GET', this.urlOf(path) + form.suffix, false); request.responseType = 'arraybuffer';
      try { request.send(); } catch (error) { this.stats.fallbacks.push(`${path}${form.suffix}: ${error.message}`); continue; }
      if (request.status !== 200) { this.stats.fallbacks.push(`${path}${form.suffix}: ${request.status}`); continue; }
      const body = new Uint8Array(request.response);
      try {
        const out = form.enc === 'gz' && isGzip(body) ? gunzip(body, entry.size) : body;
        if (out.length !== entry.size) throw new Error(`${out.length} bytes, the manifest says ${entry.size}`);
        const digest = sha256Hex(out); if (digest !== entry.sha256) throw new Error(`sha256 ${digest} does not match the manifest (${entry.sha256})`);
        bytes = out; transfer = body.length; how = form.enc === 'gz' ? (isGzip(body) ? 'gzip (the page\'s inflate, in-line)' : 'gzip decoded by the server') : 'uncompressed'; break;
      } catch (error) { this.stats.fallbacks.push(`${path}${form.suffix}: ${error.message}`); this.onEvent(`system image: ${path}${form.suffix} could not be used (${error.message})`); }
    }
    try { this.onSyncFetch?.(path, entry.size, performance.now() - started); } catch { /* the embedder's note only */ }
    if (!bytes) { this.onEvent(`system image: ${path} could not be fetched synchronously`); return null; }   // the vfs then stops the run by name (libsystem-vfs-missing): never ENOENT for a listed file
    this.loaded.set(path, bytes); this.onDemandRead.add(path);   // every file read after start-up is remembered (not only ICU items): a library the app dlopens late (CoreLocation, ...) is then in the Cache API for the next run
    const ms = performance.now() - started;
    this.stats.syncFetches.push({ path, size: bytes.length, transfer, ms, how }); this.stats.networkBytes += bytes.length; this.stats.transferBytes += transfer; this.stats.networkFiles++;
    this.cache?.put(this.#key(entry.sha256), new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {});
    this.onEvent(`system image: ${path} fetched synchronously (${(bytes.length / 1048576).toFixed(2)} MiB, ${how}, ${(transfer / 1048576).toFixed(2)} MiB transferred, ${ms.toFixed(0)} ms)${entry.onDemand ? '' : ': the loader asked for it after start-up, so the dependency walk did not know it'}`);
    return bytes;
  }
}

/**
 * The set of files dyld will ask for, found the way dyld does: the dependent libraries of the executable and of everything it pulls in, resolved with @executable_path, @loader_path,
 * @rpath and absolute install names, first in the app (appFiles: absolute virtual path -> bytes), then in the system image; libSystem (the lab's own) is not a file.
 * `alwaysLoad` are libSystem's sub-libraries the loader maps with every program. The libraries a file names are fetched together. Returns the paths it fetched.
 */
export async function fetchDependencies({ image, appFiles, executable, hleNames, alwaysLoad = [] }) {
  const dirname = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
  const normalize = (p) => { const out = []; for (const part of p.split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part); } return `/${out.join('/')}`; };
  const isHle = (name) => hleNames.includes(name) || name.startsWith('/usr/lib/system/');
  const seen = new Set(), order = [], mainDir = dirname(executable);
  let mainRpaths = null;
  const appBytes = (p) => (typeof appFiles.ensure === 'function' ? appFiles.ensure(p) : Promise.resolve(appFiles.get(p)));   // the app's binaries: expanded natively and several at once where the archive can (archive-files.mjs ensure), otherwise read as before
  const visit = async (path, bytes) => {
    const deps = readDependencies(bytes); if (path === executable) mainRpaths = deps.rpaths;
    const next = [];
    for (const d of deps.dylibs) {
      if (isHle(d.name)) continue;
      const candidates = [];
      if (d.name.startsWith('@executable_path/')) candidates.push(normalize(`${mainDir}/${d.name.slice(17)}`));
      else if (d.name.startsWith('@loader_path/')) candidates.push(normalize(`${dirname(path)}/${d.name.slice(13)}`));
      else if (d.name.startsWith('@rpath/')) for (const rp of [...deps.rpaths, ...(mainRpaths ?? [])]) candidates.push(normalize(`${rp.startsWith('@executable_path') ? mainDir + rp.slice(16) : rp.startsWith('@loader_path') ? dirname(path) + rp.slice(12) : rp}/${d.name.slice(7)}`));
      else candidates.push(d.name);
      const hit = candidates.find((c) => appFiles.has(c) || image.has(c));
      if (!hit || seen.has(hit)) continue;
      seen.add(hit);
      if (appFiles.has(hit)) next.push(appBytes(hit).then((b) => visit(hit, b)));
      else next.push(image.ensure(hit).then((b) => { order.push(hit); return visit(hit, b); }));
    }
    await Promise.all(next);
  };
  seen.add(executable); await visit(executable, await appBytes(executable));
  await Promise.all(alwaysLoad.filter((p) => image.has(p) && !seen.has(p)).map((p) => { seen.add(p); return image.ensure(p).then((b) => { order.push(p); return visit(p, b); }); }));
  return order;
}
