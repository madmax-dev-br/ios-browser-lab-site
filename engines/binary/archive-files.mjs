// The app's files in the Worker, read from the .ipa (or zipped .app) itself instead of one copy per file: the page posts the archive's bytes once and this
// map answers each path when the loader or the app reads it. A stored (uncompressed) entry is a view of the archive (no copy), checked against its CRC-32 the
// first time; a deflated one is expanded on its first read (and checked) and kept. A large bundle whose embedded frameworks the app never loads costs only
// the archive's own bytes. Same interface as the Map of path -> bytes it replaces (has, get, set, keys, size).
import { ZipArchive } from '../../lib/zip-archive.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';
import { FileZipArchive } from '../../lib/zip-file.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';
import { crc32 } from '../../lib/zip-entry.js?b=8a011bd0c73c5c8db66a3c41c41d80d76a32066c';

export class ArchiveFiles {
  /** `bytes`: the archive; `prefix`: the app directory's path in it (Payload/<Name>.app/); `base`: the virtual path the app directory is mounted at. */
  constructor(bytes, prefix, base) {   // `bytes`: the archive in memory (Uint8Array), or a File read by range (an archive over 1 GiB)
    this.zip = typeof bytes?.byteLength === 'number' && !(bytes instanceof Blob) ? new ZipArchive(bytes) : new FileZipArchive(bytes); this.names = new Map(); this.cache = new Map(); this.overrides = new Map(); this.stats = { stored: 0, inflated: 0, bytesExpanded: 0 };
    for (const n of this.zip.entries.keys()) if (n.startsWith(prefix) && !n.endsWith('/') && !n.includes('/__MACOSX/')) this.names.set(`${base}/${n.slice(prefix.length)}`, n);
  }
  get size() { return this.names.size; }
  has(path) { return this.names.has(path); }
  keys() { return this.names.keys(); }
  sizeOf(path) { const n = this.names.get(path); return n ? this.zip.entries.get(n).size : 0; }
  get(path) {
    if (this.overrides.has(path)) return this.overrides.get(path);
    const hit = this.cache.get(path); if (hit) return hit;
    const name = this.names.get(path); if (!name) return undefined;
    const e = this.zip.entries.get(name), range = this.zip.entryRange(name);
    let bytes;
    if (range.stored) {
      bytes = this.zip.rangeBytes(range.start, range.length);
      if (bytes.length !== e.size || crc32(bytes) !== e.crc) throw new Error(`the archive entry ${name} does not match its CRC-32`);
      this.stats.stored++;
    } else { bytes = this.zip.readEntrySync(name, e.size + 1); this.stats.inflated++; this.stats.bytesExpanded += bytes.length; }
    this.cache.set(path, bytes); return bytes;
  }
  /** dyld released the image (vfs.release): an expanded copy is dropped; `exists` and `list` still answer. */
  set(path, bytes) { this.cache.delete(path); this.overrides.set(path, bytes); return this; }
}
