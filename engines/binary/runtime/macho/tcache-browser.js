// The persistent translation cache in a browser (window or Worker): the Cache API stores one blob per executable path (engine/translate.js exportCache), read before
// the run so launch()'s synchronous load finds it, written back after the run (asynchronously; a failure only costs the next run its warm start). The blob's own
// key (engine version, tuning, layout) and per-region checksums decide whether its regions are used, so a stale blob is harmless.
//   const translationCache = await openBrowserTranslationCache(executablePath);   launch({ ..., translationCache })
const openedCaches = new Map();
function openCache(name) {
  if (typeof caches === 'undefined') return Promise.resolve(null);
  let p = openedCaches.get(name);
  if (!p) {
    p = caches.open(name).catch(() => { openedCaches.delete(name); return null; });
    openedCaches.set(name, p);
  }
  return p;
}
export function preloadBrowserTranslationCache(name = 'lab-translation-cache-v1') {
  openCache(name);
}
export async function openBrowserTranslationCache(executable, { name = 'lab-translation-cache-v1', build = null } = {}) {
  const url = `https://lab.invalid/tcache/${encodeURIComponent(executable)}`;   // a Cache API key only: never fetched
  let blob = null, cache = null, modCachePromise = null;
  try { cache = await openCache(name); const hit = cache ? await cache.match(url) : null; if (hit) blob = new Uint8Array(await hit.arrayBuffer()); } catch { cache = null; }
  const openModCache = () => {
    if (modCachePromise === null) {
      modCachePromise = (typeof caches !== 'undefined' && typeof WebAssembly?.compileStreaming === 'function')
        ? caches.open('lab-wasm-modules-v1').catch(() => null)
        : Promise.resolve(null);
    }
    return modCachePromise;
  };
  const modUrl = key => `https://lab.invalid/wasm-mod/${encodeURIComponent(key)}`;
  return {
    build,   // the lab build (the page's ?b=): in the cache's key (engine/translate.js cacheKey), so a blob or module of another build is never used
    bytes: blob?.length ?? 0,   // the size of the stored blob when it was read (0: none): the embedder can tell a warm start from a cold one before the launch
    // the blob is handed over once and forgotten here: launch() copies the regions it uses out of it (importCache), so keeping it would hold its size
    // (14 MiB for a large app, measured in Chrome with tools/chrome-memory.mjs) for the whole run
    load: exe => { if (exe !== executable) return null; const b = blob; blob = null; return b; },
    save: (exe, bytes) => { if (exe !== executable || !cache) return; cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {}); },
    moduleCache: (typeof caches !== 'undefined' && typeof WebAssembly?.compileStreaming === 'function') ? {
      match: key => openModCache().then(c => c ? c.match(modUrl(key)) : undefined),
      put: (key, bytes) => openModCache().then(c => c?.put(modUrl(key), new Response(bytes, { headers: { 'content-type': 'application/wasm' } }))).catch(() => {}),
    } : null,
  };
}
