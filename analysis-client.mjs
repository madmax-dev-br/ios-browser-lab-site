// The page's side of the helper Worker (analysis-worker.mjs): opens an app there and returns its analysis, icon, launch colours and a Bundle whose files are read from the helper on demand. If the helper cannot be
// started (no module Workers, a blocked script) the same work runs on the main thread, as it did before, and says so.
import { Bundle, BundleError, openInput } from './ios/bundle.mjs';

export function createAnalysisClient({ onProgress = () => {}, note = () => {} } = {}) {
  let worker = null, failed = false, nextId = 1; const pending = new Map();
  const spawn = () => {
    if (worker || failed) return worker;
    try {
      worker = new Worker(new URL('./analysis-worker.mjs', import.meta.url), { type: 'module', name: 'analysis' });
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
    /** Opens `input` (a File, or [{ path, file }] for a folder): { bundle, info, styles, icon: { blob, from } | null }. */
    async open(input) {
      if (spawn()) {
        try {
          const r = await call('open', { input });
          const entries = new Map(r.entries.map(([path, size]) => [path, { size, read: async () => (await call('read', { path })).bytes, head: async (n) => (await call('head', { path, n })).bytes }]));
          const bundle = new Bundle({ name: r.name, kind: r.kind, source: r.source, entries, warnings: r.warnings });
          bundle.handOver = r.prefix ? async () => { const h = await call('handOver'); return { bytes: h.bytes, prefix: h.prefix, transfer: [h.bytes.buffer] }; } : null;
          if (!bundle.handOver) delete bundle.handOver;
          bundle.archive = r.prefix ? { prefix: r.prefix } : undefined;
          return { bundle, info: r.info, styles: r.styles, icon: r.iconBlob ? { blob: r.iconBlob, from: r.iconFrom } : null, where: 'helper Worker' };
        } catch (error) { if (error?.message !== 'no helper' && !/analysis helper failed/.test(error?.message ?? '')) throw error; }
      }
      const { analyzeBundle } = await import('./ios/analyze.mjs'), { readAppIcon } = await import('./ios/app-icon.mjs'), { launchStyles } = await import('./ios/launch-style.mjs');
      const bundle = await openInput(input, { onProgress }), info = await analyzeBundle(bundle);
      return { bundle, info, styles: await launchStyles(bundle).catch(() => null), icon: await readAppIcon(bundle).catch(() => null), where: 'main thread' };
    },
  };
}
