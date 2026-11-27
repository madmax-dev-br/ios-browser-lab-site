// The persistent translation cache in a browser (window or Worker): the Cache API stores one blob per executable path (engine/translate.js exportCache), read before
// the run so launch()'s synchronous load finds it, written back after the run (asynchronously; a failure only costs the next run its warm start). The blob's own
// key (engine version, tuning, layout) and per-region checksums decide whether its regions are used, so a stale blob is harmless.
//   const translationCache = await openBrowserTranslationCache(executablePath);   launch({ ..., translationCache })
export async function openBrowserTranslationCache(executable, { name = 'lab-translation-cache-v1' } = {}) {
  const url = `https://lab.invalid/tcache/${encodeURIComponent(executable)}`;   // a Cache API key only: never fetched
  let blob = null, cache = null;
  try { cache = await caches.open(name); const hit = await cache.match(url); if (hit) blob = new Uint8Array(await hit.arrayBuffer()); } catch { cache = null; }
  return {
    load: exe => (exe === executable ? blob : null),
    save: (exe, bytes) => { if (exe !== executable || !cache) return; cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {}); },
  };
}
