// The app's data container, persisted per bundle id in IndexedDB (same origin, used by the Worker and by the page's Container panel). A snapshot is what the engine's libsystem/container.js
// gives and takes: { "<absolute path>": { dir, mode, mtime, data: Uint8Array } } for everything under the app's HOME (UserDefaults plist, Documents, Library, tmp is cleared: /tmp is not kept).
// treeOf() turns a snapshot into the tree the Container panel shows (plists parsed to values).
import { parsePlist } from '../../ios/plist.mjs';

const DB = 'ios-lab-containers', STORE = 'containers';
const open = () => new Promise((resolve, reject) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const tx = async (mode, fn) => { const db = await open(); try { return await new Promise((resolve, reject) => { const t = db.transaction(STORE, mode), req = fn(t.objectStore(STORE)); t.oncomplete = () => resolve(req?.result); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error); }); } finally { db.close(); } };

export async function loadContainer(bundleId) { try { return (await tx('readonly', (s) => s.get(bundleId))) ?? null; } catch { return null; } }
export async function saveContainer(bundleId, snapshot) { await tx('readwrite', (s) => s.put(snapshot, bundleId)); }
export async function deleteContainer(bundleId) { try { await tx('readwrite', (s) => { s.delete(bundleId); s.delete(`sys:${bundleId}`); return s.delete(`kv:${bundleId}`); }); return true; } catch { return false; } }
// SwiftUI's @AppStorage goes through the host's key-value store (swiftui_host_kv_*), not NSUserDefaults: it is kept beside the container, per bundle id, as { key: string value }
export async function loadKV(bundleId) { try { return (await tx('readonly', (s) => s.get(`kv:${bundleId}`))) ?? {}; } catch { return {}; } }
export async function saveKV(bundleId, kv) { await tx('readwrite', (s) => s.put(kv, `kv:${bundleId}`)); }
// What the device keeps for an app OUTSIDE its container (services/HOST-CONTRACT.md, security/HOST-CONTRACT.md): the person's permission choices ({ service: code | { code, options } }), the system's state for the app
// ({ key: text }: pending and delivered notifications) and the keychain (bytes). Kept beside the container, per bundle id, and removed with the app's data.
export const emptySystem = () => ({ permissions: {}, state: {}, keychain: null });
export async function loadSystem(bundleId) { try { return { ...emptySystem(), ...((await tx('readonly', (s) => s.get(`sys:${bundleId}`))) ?? {}) }; } catch { return emptySystem(); } }
export async function saveSystem(bundleId, system) { await tx('readwrite', (s) => s.put(system, `sys:${bundleId}`)); }
/** The tree node the Container panel shows for the host key-value store. */
export const kvNode = (kv) => (Object.keys(kv ?? {}).length ? [{ name: 'AppStorage (host key-value store)', children: Object.entries(kv).map(([k, v]) => ({ name: k, value: v })) }] : []);

/** The snapshot without /tmp (tmp is cleared between runs), or null when nothing is left. */
export function persistable(snapshot, home) {
  const out = {}; let n = 0; for (const [p, e] of Object.entries(snapshot ?? {})) if ((p === home || p.startsWith(`${home}/`)) && !p.startsWith(`${home}/tmp/`)) { out[p] = e; n++; }   // tmp is cleared between runs
  return n ? out : null;
}

/** [{ name, path, size?, children?, value? }] of the container below `home`; plist files carry their parsed value. */
export function treeOf(snapshot, home) {
  const root = { name: 'Container', path: home, children: [] }, byPath = new Map([[home, root]]);
  const entries = Object.entries(snapshot ?? {}).filter(([p]) => p.startsWith(`${home}/`)).sort(([a], [b]) => a.localeCompare(b));
  for (const [p, e] of entries) {
    const parent = byPath.get(p.slice(0, p.lastIndexOf('/'))) ?? root, node = { name: p.slice(p.lastIndexOf('/') + 1), path: p };
    if (e.dir) { node.children = []; byPath.set(p, node); } else { node.size = e.data?.length ?? 0; if (/\.plist$/.test(p) && e.data?.length) { try { node.value = JSON.parse(JSON.stringify(parsePlist(e.data), (k, v) => (v instanceof Uint8Array ? `<${v.length} bytes>` : v))); } catch { /* not a plist the page reads */ } } }
    parent.children.push(node);
  }
  return root.children;
}
