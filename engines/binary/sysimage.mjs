// The system image as the Worker sees it: a static directory (runtime/system-image/<install path>) with a generated manifest { files: { path: { size, sha256, installName } } }.
// A file is fetched only when the loader needs it (ensure(): the dependency walk of the app, before dyld runs), streamed with progress, checked against its sha256 and kept in the
// Cache API under a key made of the hash, so a second run (or another page of the same origin) reads it from disk and the network sees nothing. Nothing leaves the page's origin.
// dyld itself asks for bytes synchronously (vfs): bytes() answers from what was fetched, and for a file the walk could not know (dlopen of a path chosen at run time) falls back to a
// synchronous XMLHttpRequest, which a Worker may use; that is recorded in stats.syncFetches and listed in the run's report.
import { selectArm64 } from './runtime/macho/macho.js';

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

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

export class SystemImage {
  /** `base`: URL of the system-image directory (ending in /). `onProgress({ path, received, size })` while a file streams in. */
  constructor(base, { onProgress = () => {}, onEvent = () => {} } = {}) {
    this.base = base; this.onProgress = onProgress; this.onEvent = onEvent;
    this.files = {}; this.dirs = new Set(); this.loaded = new Map();   // path -> Uint8Array
    this.stats = { fetched: [], networkBytes: 0, cacheBytes: 0, networkFiles: 0, cacheFiles: 0, syncFetches: [], cacheAvailable: true, verified: typeof crypto?.subtle?.digest === 'function' };
  }
  /** `config`: 'release' lays the manifest's release variants (the optimized SwiftUI, Combine, CoreGraphics, QuartzCore) over the shared files, 'debug' keeps the shared ones. */
  async init(config = 'debug') {
    const response = await fetch(new URL('manifest.json', this.base), { cache: 'no-store' });
    if (!response.ok) throw new Error(`the system image manifest ${new URL('manifest.json', this.base).pathname} answered ${response.status}: run tools/sync-binary-engine.sh`);
    const manifest = await response.json(); this.files = manifest.files;
    // a site that serves only the release variants: the debug build asked for does not exist there, so the release one runs and the report says so
    if (config !== 'release' && Object.values(manifest.files).some((e) => e.notPublished)) { config = 'release'; this.onEvent('system image: this site serves only the release SwiftUI build, so release runs instead of the debug build that was selected'); }
    this.config = config; this.releaseBase = new URL('../system-image-release/', this.base).href;
    if (config === 'release') for (const [p, e] of Object.entries(manifest.release ?? {})) { const was = this.files[p]; this.files[p] = { ...e, installName: was?.installName ?? null, variant: 'release' }; }
    for (const path of Object.keys(this.files)) { let d = path; while ((d = d.slice(0, d.lastIndexOf('/')))) this.dirs.add(d); }
    try { this.cache = await caches.open(CACHE_NAME); } catch { this.cache = null; this.stats.cacheAvailable = false; }
  }
  urlOf(path) { return new URL(path.slice(1), this.files[path]?.variant === 'release' ? this.releaseBase : this.base).href; }
  has(path) { return Object.hasOwn(this.files, path); }
  /** The same key for every path of one file (the manifest records links; identical bytes are NOT an alias): what dyld uses to map one image per file. */
  canon(path) { return this.files[path]?.link ?? path; }
  identity(path) { return this.canon(path); }
  isDir(path) { return this.dirs.has(path); }
  /** The loader no longer needs the bytes of `path` (macho/dyld.js release): they are dropped; a later bytes() would fetch them again, and the dependency walk has already seen them. */
  release(path) { this.loaded.delete(this.canon(path)); }
  #key(sha256) { return new Request(new URL(`.by-hash/${sha256}`, this.base).href); }
  /** The bytes of `path` (fetched or cached), or null when the manifest has no such file. */
  async ensure(path) {
    path = this.canon(path);
    if (this.loaded.has(path)) return this.loaded.get(path);
    const entry = this.files[path]; if (!entry) return null;
    const started = performance.now(); let bytes = null, source = 'network';
    try { const hit = await this.cache?.match(this.#key(entry.sha256)); if (hit) { const buffer = await hit.arrayBuffer(); if (buffer.byteLength === entry.size) { bytes = new Uint8Array(buffer); source = 'cache'; } } } catch { /* the cache cannot be read: the network is used */ }
    if (!bytes) {
      const response = await fetch(this.urlOf(path));
      if (!response.ok) throw new Error(`fetching ${path} answered ${response.status}`);
      bytes = new Uint8Array(entry.size); let received = 0, lastReport = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        if (received + value.length > entry.size) throw new Error(`${path} is larger than the manifest says (${entry.size} bytes)`);
        bytes.set(value, received); received += value.length;
        const now = performance.now(); if (now - lastReport > 100) { lastReport = now; this.onProgress({ path, received, size: entry.size }); }
      }
      if (received !== entry.size) throw new Error(`${path}: received ${received} bytes, the manifest says ${entry.size}`);
      if (this.stats.verified) { const digest = hex(await crypto.subtle.digest('SHA-256', bytes)); if (digest !== entry.sha256) throw new Error(`${path}: sha256 ${digest} does not match the manifest (${entry.sha256})`); }
      try { await this.cache?.put(this.#key(entry.sha256), new Response(bytes.slice(), { headers: { 'content-type': 'application/octet-stream' } })); } catch { this.stats.cacheAvailable = false; }
    }
    const ms = performance.now() - started;
    this.stats.fetched.push({ path, size: entry.size, ms, source });
    if (source === 'network') { this.stats.networkBytes += entry.size; this.stats.networkFiles++; } else { this.stats.cacheBytes += entry.size; this.stats.cacheFiles++; }
    this.onEvent(`system image: ${path} ${(entry.size / 1048576).toFixed(2)} MiB from the ${source} in ${ms.toFixed(0)} ms`);
    this.loaded.set(path, bytes); return bytes;
  }
  /** Synchronous lookup for dyld's vfs: what was fetched; else, for a file in the manifest, a synchronous XMLHttpRequest (recorded); else null. */
  bytes(path) {
    path = this.canon(path);
    const have = this.loaded.get(path); if (have) return have;
    const entry = this.files[path]; if (!entry) return null;
    const request = new XMLHttpRequest(); request.open('GET', this.urlOf(path), false); request.responseType = 'arraybuffer'; request.send();
    if (request.status !== 200) return null;
    const bytes = new Uint8Array(request.response); this.loaded.set(path, bytes);
    this.stats.syncFetches.push({ path, size: bytes.length }); this.stats.networkBytes += bytes.length; this.stats.networkFiles++;
    this.onEvent(`system image: ${path} fetched synchronously (${(bytes.length / 1048576).toFixed(2)} MiB): the loader asked for it after start-up, so the dependency walk did not know it`);
    return bytes;
  }
}

/**
 * The set of files dyld will ask for, found the way dyld does: the dependent libraries of the executable and of everything it pulls in, resolved with @executable_path, @loader_path,
 * @rpath and absolute install names, first in the app (appFiles: absolute virtual path -> bytes), then in the system image; libSystem (the lab's own) is not a file.
 * `alwaysLoad` are libSystem's sub-libraries the loader maps with every program. Returns the paths it fetched, in order.
 */
export async function fetchDependencies({ image, appFiles, executable, hleNames, alwaysLoad = [] }) {
  const dirname = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
  const normalize = (p) => { const out = []; for (const part of p.split('/')) { if (part === '..') out.pop(); else if (part && part !== '.') out.push(part); } return `/${out.join('/')}`; };
  const isHle = (name) => hleNames.includes(name) || name.startsWith('/usr/lib/system/');
  const seen = new Map(), order = [], mainDir = dirname(executable);
  let mainRpaths = [];
  const visit = async (path, bytes) => {
    if (seen.has(path)) return; const deps = readDependencies(bytes); seen.set(path, deps); if (path === executable) mainRpaths = deps.rpaths;
    for (const d of deps.dylibs) {
      if (isHle(d.name)) continue;
      const candidates = [];
      if (d.name.startsWith('@executable_path/')) candidates.push(normalize(`${mainDir}/${d.name.slice(17)}`));
      else if (d.name.startsWith('@loader_path/')) candidates.push(normalize(`${dirname(path)}/${d.name.slice(13)}`));
      else if (d.name.startsWith('@rpath/')) for (const rp of [...deps.rpaths, ...mainRpaths]) candidates.push(normalize(`${rp.startsWith('@executable_path') ? mainDir + rp.slice(16) : rp.startsWith('@loader_path') ? dirname(path) + rp.slice(12) : rp}/${d.name.slice(7)}`));
      else candidates.push(d.name);
      for (const c of candidates) {
        if (appFiles.has(c)) { await visit(c, appFiles.get(c)); break; }
        if (image.has(c)) { const b = await image.ensure(c); order.push(c); await visit(c, b); break; }
      }
    }
  };
  await visit(executable, appFiles.get(executable));
  for (const extra of alwaysLoad) if (image.has(extra) && !seen.has(extra)) { const b = await image.ensure(extra); order.push(extra); await visit(extra, b); }
  return order;
}
