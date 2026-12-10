// Installed apps: opening an .ipa / .app installs it in this browser, as the Android lab keeps its APKs. One IndexedDB record per bundle id:
//   { bundleId, name, version, build, size, installedAt, updatedAt, kind: 'file' | 'folder', fileName, blob | files: [{ path, blob }], icon: Blob | null,
//     iconDark: Blob | null (the catalog's own dark variant of the icon, shown in dark appearance) }
// The bundle is stored as the Blob(s) the page was given: IndexedDB writes them to disk (no copy is built in memory), and reading one back gives a disk-backed
// Blob again. Reinstalling the same bundle id replaces the bundle and keeps its data container (container-store.mjs, keyed by bundle id), as iOS does.
// Nothing leaves the browser. A full disk or a refused quota fails by name (QuotaExceededError).
const DB = 'ios-lab-installed', STORE = 'apps', META_STORE = 'meta';
let dbp = null;
function toMetaRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const blobLike = (v) => v instanceof Blob || v instanceof ArrayBuffer;
  const files = Array.isArray(r.files) ? r.files : null;
  const kind = r.kind === 'folder' || (files && files.length && !blobLike(r.blob)) ? 'folder' : 'file';
  const hasBundle = r.hasBundle !== undefined ? !!r.hasBundle : (kind === 'folder' ? !!(files && files.some((f) => f && typeof f.path === 'string' && blobLike(f.blob))) : blobLike(r.blob));
  return {
    bundleId: r.bundleId, name: r.name, version: r.version ?? null, build: r.build ?? null, size: r.size ?? 0,
    installedAt: r.installedAt, updatedAt: r.updatedAt, kind, fileName: r.fileName,
    icon: r.icon ?? null, iconDark: r.iconDark ?? null,
    urlSchemes: Array.isArray(r.urlSchemes) ? r.urlSchemes : undefined,
    storedAs: r.storedAs, metaOnly: true, hasBundle,
  };
}
function db() {
  if (typeof indexedDB !== 'object' || !indexedDB) return Promise.reject(new InstallError('this browser offers no IndexedDB here (a private window, or storage turned off): apps are not installed, they run only while the page is open', 'no-indexeddb'));
  dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'bundleId' });
      if (!d.objectStoreNames.contains(META_STORE)) {
        const ms = d.createObjectStore(META_STORE, { keyPath: 'bundleId' });
        const cur = r.transaction.objectStore(STORE).openCursor();
        cur.onsuccess = () => {
          const c = cur.result; if (!c) return;
          const m = toMetaRecord(c.value); if (m) ms.put(m);
          c.continue();
        };
      }
    };
    r.onsuccess = () => {
      const d = r.result;
      d.onversionchange = () => { d.close(); dbp = null; };
      resolve(d);
    };
    r.onerror = () => { dbp = null; reject(r.error); };
  });
  return dbp;
}
const tx = async (mode, fn, stores = STORE) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    const s = Array.isArray(stores) ? stores.map((name) => t.objectStore(name)) : t.objectStore(stores);
    let out; Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => resolve(out); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error ?? new Error('the transaction was aborted'));
  });
};
const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export class InstallError extends Error { constructor(message, code) { super(message); this.name = 'InstallError'; this.code = code; } }

/** The key an app is installed under: its bundle id; a command-line program without Info.plist is keyed by its executable's name. */
export const installKey = (info) => info?.bundleId ?? (info?.commandLine ? `command:${info.executableName}` : null);

/** Installs (or replaces) an app. `source`: a File/Blob (an .ipa, a zipped .app or a bare program), or [{ path, file }] (an .app folder). Returns the record without its bytes. */
export async function install(info, source, icon = null, iconDark = null) {
  const bundleId = installKey(info); if (!bundleId) throw new InstallError('the app has no bundle id (CFBundleIdentifier): it cannot be installed', 'no-bundle-id');
  const folder = Array.isArray(source), size = folder ? source.reduce((a, f) => a + f.file.size, 0) : source.size;
  let was = null; try { was = await get(bundleId, { meta: true }); } catch { /* first install */ }
  const now = new Date().toISOString();
  const record = { bundleId, name: info.displayName ?? info.bundleDir ?? info.executableName ?? bundleId, version: info.shortVersion ?? null, build: info.buildVersion ?? null, size, installedAt: was?.installedAt ?? now, updatedAt: now, kind: folder ? 'folder' : 'file', fileName: folder ? (source[0]?.path.split('/')[0] ?? 'App.app') : source.name ?? `${bundleId}.ipa`, icon, iconDark };
  record.urlSchemes = (info.urlSchemes ?? []).filter((scheme) => typeof scheme === 'string');
  if (folder) record.files = source.map((f) => ({ path: f.path, blob: f.file })); else record.blob = source;
  try {
    try { await tx('readwrite', ([s, ms]) => { s.put(record); ms.put(toMetaRecord(record)); }, [STORE, META_STORE]); }
    catch (error) {
      // a browser that cannot keep a Blob in IndexedDB (DataCloneError): the bytes are stored instead (one copy, in this call only), said in the record
      if (error?.name !== 'DataCloneError') throw error;
      if (folder) record.files = await Promise.all(record.files.map(async (f) => ({ path: f.path, blob: await f.blob.arrayBuffer() }))); else record.blob = await source.arrayBuffer();
      if (record.icon) record.icon = await record.icon.arrayBuffer();
      if (record.iconDark) record.iconDark = await record.iconDark.arrayBuffer();
      record.storedAs = 'bytes (this browser cannot store a Blob in IndexedDB)';
      await tx('readwrite', ([s, ms]) => { s.put(record); ms.put(toMetaRecord(record)); }, [STORE, META_STORE]);
    }
  } catch (error) {
    if (error?.name === 'QuotaExceededError') throw new InstallError(`not installed: this browser refused the space for ${(size / 1048576).toFixed(1)} MiB (QuotaExceededError). Free space or remove another installed app.`, 'quota');
    throw new InstallError(`not installed: IndexedDB refused the record (${error?.name ?? 'Error'}: ${error?.message ?? error})`, 'storage');
  }
  navigator.storage?.persist?.().catch(() => {});
  return { ...meta(record), replaced: !!was };
}
/** A record written by any earlier build, read as this one needs it: the fields the page derives (name, version, kind, fileName, icon) are re-derived when missing or of another type, never trusted; a record whose
 *  bundle bytes are unreadable has `broken` set (the page then says so by name and asks for the file again) instead of failing later inside the engine. Nothing the engine uses comes from the record: the page reads
 *  the bundle again with today's analysis each time an app opens. */
export function normalizeRecord(r) {
  if (!r || typeof r !== 'object') return null; const id = typeof r.bundleId === 'string' ? r.bundleId : null; if (!id) return null;
  const blobLike = (v) => v instanceof Blob || v instanceof ArrayBuffer, files = Array.isArray(r.files) ? r.files.filter((f) => f && typeof f.path === 'string' && blobLike(f.blob)) : null;
  const kind = r.kind === 'folder' || (files && files.length && !blobLike(r.blob)) ? 'folder' : 'file', size = Number.isFinite(r.size) ? r.size : 0;
  const broken = r.metaOnly ? !r.hasBundle : (kind === 'folder' ? !files?.length : !blobLike(r.blob));
  return { ...r, bundleId: id, name: typeof r.name === 'string' && r.name ? r.name : id.split('.').pop(), version: typeof r.version === 'string' ? r.version : null, build: typeof r.build === 'string' ? r.build : null, size,
    installedAt: typeof r.installedAt === 'string' ? r.installedAt : new Date(0).toISOString(), updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : (typeof r.installedAt === 'string' ? r.installedAt : new Date(0).toISOString()),
    kind, fileName: typeof r.fileName === 'string' && r.fileName ? r.fileName : `${id}.ipa`, files: files ?? undefined, icon: blobLike(r.icon) ? r.icon : null, iconDark: blobLike(r.iconDark) ? r.iconDark : null, broken: broken ? `the stored copy of ${id} has no readable bundle (a record from an older build): open the .ipa again to reinstall it; its data is kept` : null };
}
const asBlob = (v) => (v instanceof ArrayBuffer ? new Blob([v]) : v);
const meta = (r) => ({ bundleId: r.bundleId, name: r.name, version: r.version, build: r.build, size: r.size, installedAt: r.installedAt, updatedAt: r.updatedAt, kind: r.kind, fileName: r.fileName, broken: r.broken ?? null, icon: r.icon ? asBlob(r.icon) : null, iconDark: r.iconDark ? asBlob(r.iconDark) : null, urlSchemes: Array.isArray(r.urlSchemes) ? r.urlSchemes : undefined, storedAs: r.storedAs ?? 'Blob' });
/** Every installed app (without bytes), by name. */
export async function list() { const all = await tx('readonly', (s) => req(s.getAll()), META_STORE); return (all ?? []).map(normalizeRecord).filter(Boolean).map(meta).sort((a, b) => a.name.localeCompare(b.name)); }
/** One installed app: { ...meta, input } where input is what openApp takes (a File, or [{ path, file }] for a folder). */
export async function get(bundleId, { meta: onlyMeta = false } = {}) {
  const store = onlyMeta ? META_STORE : STORE;
  const r = normalizeRecord(await tx('readonly', (s) => req(s.get(bundleId)), store)); if (!r) return null;
  if (r.broken && !onlyMeta) throw new InstallError(r.broken, 'broken');
  if (onlyMeta) return meta(r);
  const input = r.kind === 'folder' ? r.files.map((f) => ({ path: f.path, file: new File([asBlob(f.blob)], f.path.split('/').pop()) })) : new File([asBlob(r.blob)], r.fileName);
  return { ...meta(r), input };
}
/** Replaces an installed app's icons (read again from its bundle when it opens: a record kept by an earlier build may have none, or not the dark one). Returns false when the app is not installed. */
export async function setIcons(bundleId, icon, iconDark = null) {
  return tx('readwrite', async ([s, ms]) => { const r = await req(s.get(bundleId)); if (!r) return false; r.icon = icon; r.iconDark = iconDark; s.put(r); ms.put(toMetaRecord(r)); return true; }, [STORE, META_STORE]);
}
/** Removes the installed bundle (its data container is removed separately, by the caller's explicit choice). */
export async function remove(bundleId) { await tx('readwrite', ([s, ms]) => { s.delete(bundleId); ms.delete(bundleId); }, [STORE, META_STORE]); }
