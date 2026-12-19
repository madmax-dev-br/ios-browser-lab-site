// The page's side of the helper Worker (analysis-worker.mjs): opens an app there and returns its analysis, icon, launch colours and a Bundle whose files are read from the helper on demand. If the helper cannot be
// started (no module Workers, a blocked script) the same work runs on the main thread, as it did before, and says so.
import { Bundle, BundleError, openInput, readBundleURLSchemes } from './ios/bundle.mjs?b=cdd17d2e981df07fba439b39642016f314a5b85d';

export function createAnalysisClient({ onProgress = () => {}, note = () => {} } = {}) {
  let worker = null, failed = false, nextId = 1; const pending = new Map();
  const spawn = () => {
    if (worker || failed) return worker;
    try {
      const rt = new URLSearchParams(location.search).get('range-threshold'), url = new URL('./analysis-worker.mjs?b=cdd17d2e981df07fba439b39642016f314a5b85d', import.meta.url); if (rt !== null) url.searchParams.set('rt', rt); const b = document.querySelector('meta[name="lab-build"]')?.content; if (b) url.searchParams.set('b', b);   // dev switch: ?range-threshold=0 reads every archive by range
      worker = new Worker(url, { type: 'module', name: 'analysis' });
      worker.onmessage = ({ data }) => {
        if (data?.event === 'progress') { onProgress(data); return; }
        const p = pending.get(data?.id); if (!p) return; pending.delete(data.id);
        if (data.ok) p.resolve(data.value); else p.reject(data.error.isBundleError ? new BundleError(data.error.message, data.error.code ?? 'bad-input') : Object.assign(new Error(data.error.message), { name: data.error.name, workerStack: data.error.stack }));
      };
      worker.onerror = (event) => { const error = new Error(`the analysis helper failed: ${event.message || 'it could not start'}`); for (const p of pending.values()) p.reject(error); pending.clear(); worker?.terminate(); worker = null; failed = true; note(`the analysis helper Worker is not available (${event.message || 'error'}): reading apps on the page's main thread`); };
    } catch (error) { failed = true; worker = null; note(`the analysis helper Worker is not available (${error.message}): reading apps on the page's main thread`); }
    return worker;
  };
  const call = (op, args = {}, transfer = []) => new Promise((resolve, reject) => { const w = spawn(); if (!w) { reject(new Error('no helper')); return; } const id = nextId++; pending.set(id, { resolve, reject }); w.postMessage({ id, op, ...args }, transfer); });
  return {
    /** Starts the helper ahead of the first open (app.mjs, while the page is idle): its modules are loaded then, not after the visitor picks an app. */
    warm() { spawn(); },
    async readURLSchemes(input) {
      if (spawn()) {
        try { return await call('urlSchemes', { input }); }
        catch (error) { if (!failed) throw error; }
      }
      return readBundleURLSchemes(input);
    },
    /** Opens `input` (a File, or [{ path, file }] for a folder): { bundle, info, styles, icon: { blob, from, dark: { blob, from } | null } | null, iconWhy: [reasons an icon source was passed over] }. */
    async open(input, { skipVisuals = false } = {}) {
      if (spawn()) {
        try {
          let r;
          if (Array.isArray(input) && input.length > 200) { for (let i = 0; i < input.length; i += 200) { await call('stage', { files: input.slice(i, i + 200) }); await new Promise((res) => setTimeout(res, 0)); } r = await call('open', { staged: true, skipVisuals }); }   // a folder: its Files go over in slices
          else r = await call('open', { input, skipVisuals });
          const entries = new Map(r.entries.map(([path, size]) => [path, { size, read: async () => (await call('read', { path })).bytes, head: async (n) => (await call('head', { path, n })).bytes }]));
          const bundle = new Bundle({ name: r.name, kind: r.kind, source: r.source, entries, warnings: r.warnings });
          bundle.handOver = r.prefix ? async () => {
            const h = await call('handOver');
            const preloaded = h.preloaded ?? [];
            const transfer = h.bytes ? [h.bytes.buffer] : [];
            for (const p of preloaded) if (p.bytes?.buffer && !transfer.includes(p.bytes.buffer)) transfer.push(p.bytes.buffer);
            return { bytes: h.bytes ?? null, file: h.file ?? null, prefix: h.prefix, preloaded, transfer };
          } : null;
          if (!bundle.handOver) delete bundle.handOver;
          bundle.archive = r.prefix ? { prefix: r.prefix } : undefined;
          return { bundle, info: r.info, styles: r.styles, icon: r.iconBlob ? { blob: r.iconBlob, from: r.iconFrom, dark: r.iconDark ?? null } : null, iconWhy: r.iconWhy ?? [], where: 'helper Worker' };
        } catch (error) { if (error?.message !== 'no helper' && !/analysis helper failed/.test(error?.message ?? '')) throw error; }
      }
      const { analyzeBundle } = await import('./ios/analyze.mjs?b=cdd17d2e981df07fba439b39642016f314a5b85d'), { readAppIcon } = await import('./ios/app-icon.mjs?b=cdd17d2e981df07fba439b39642016f314a5b85d'), { launchStyles } = await import('./ios/launch-style.mjs?b=cdd17d2e981df07fba439b39642016f314a5b85d');
      const bundle = await openInput(input, { onProgress }), info = await analyzeBundle(bundle);
      const styles = skipVisuals ? null : await launchStyles(bundle).catch(() => null);
      const icon = skipVisuals ? { blob: null, why: [] } : await readAppIcon(bundle).catch((e) => ({ blob: null, why: [`the icon cannot be read (${e.message})`] }));
      return { bundle, info, styles, icon: icon?.blob ? { blob: icon.blob, from: icon.from, dark: icon.dark ?? null } : null, iconWhy: icon?.why ?? [], where: 'main thread' };
    },
  };
}
