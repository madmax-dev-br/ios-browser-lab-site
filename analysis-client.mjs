// The page's side of the helper Worker (analysis-worker.mjs): opens an app there and returns its analysis, icon, launch colours and a Bundle whose files are read from the helper on demand. If the helper cannot be
// started (no module Workers, a blocked script) the same work runs on the main thread, as it did before, and says so.
import { Bundle, BundleError, openInput, readBundleURLSchemes } from './ios/bundle.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';

export function createAnalysisClient({ onProgress = () => {}, note = () => {} } = {}) {
  let worker = null, failed = false, nextId = 1, idleTimer = null, activeHandedOver = false; const pending = new Map();
  const clearIdle = () => { if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; } };
  const scheduleIdleReclaim = (delay = 2000) => {
    clearIdle();
    if (!worker || pending.size > 0 || !activeHandedOver) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (worker && pending.size === 0 && activeHandedOver) {
        try { worker.terminate(); } catch {}
        worker = null;
      }
    }, delay);
  };
  const spawn = () => {
    clearIdle();
    if (worker || failed) return worker;
    try {
      const rt = new URLSearchParams(location.search).get('range-threshold'), url = new URL('./analysis-worker.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3', import.meta.url); if (rt !== null) url.searchParams.set('rt', rt); const b = document.querySelector('meta[name="lab-build"]')?.content; if (b) url.searchParams.set('b', b);   // dev switch: ?range-threshold=0 reads every archive by range
      worker = new Worker(url, { type: 'module', name: 'analysis' });
      worker.onmessage = ({ data }) => {
        if (data?.event === 'progress') { onProgress(data); return; }
        const p = pending.get(data?.id); if (!p) return; pending.delete(data.id);
        if (data.ok) p.resolve(data.value); else p.reject(data.error.isBundleError ? new BundleError(data.error.message, data.error.code ?? 'bad-input') : Object.assign(new Error(data.error.message), { name: data.error.name, workerStack: data.error.stack }));
        if (pending.size === 0 && activeHandedOver) scheduleIdleReclaim(1500);
      };
      worker.onerror = (event) => { clearIdle(); const error = new Error(`the analysis helper failed: ${event.message || 'it could not start'}`); for (const p of pending.values()) p.reject(error); pending.clear(); worker?.terminate(); worker = null; failed = true; note(`the analysis helper Worker is not available (${event.message || 'error'}): reading apps on the page's main thread`); };
    } catch (error) { failed = true; worker = null; note(`the analysis helper Worker is not available (${error.message}): reading apps on the page's main thread`); }
    return worker;
  };
  const call = (op, args = {}, transfer = []) => new Promise((resolve, reject) => { const w = spawn(); if (!w) { reject(new Error('no helper')); return; } const id = nextId++; pending.set(id, { resolve, reject }); w.postMessage({ id, op, ...args }, transfer); });
  return {
    /** Keeps idle memory lean: the helper Worker is spawned lazily only for large (>8 MiB) bundles or folders. */
    warm() {},
    async readURLSchemes(input) {
      if (input instanceof Blob && input.size <= 8 * 1048576) return readBundleURLSchemes(input);
      if (spawn()) {
        try { return await call('urlSchemes', { input }); }
        catch (error) { if (!failed) throw error; }
      }
      return readBundleURLSchemes(input);
    },
    /** Opens `input` (a File, or [{ path, file }] for a folder): { bundle, info, styles, icon: { blob, from, dark: { blob, from } | null } | null, iconWhy: [reasons an icon source was passed over] }. */
    async open(input, { skipVisuals = false } = {}) {
      activeHandedOver = false;
      const smallInline = input instanceof Blob && input.size <= 8 * 1048576;
      if (!smallInline && spawn()) {
        try {
          let r;
          if (Array.isArray(input) && input.length > 200) { for (let i = 0; i < input.length; i += 200) { await call('stage', { files: input.slice(i, i + 200) }); await new Promise((res) => setTimeout(res, 0)); } r = await call('open', { staged: true, skipVisuals }); }   // a folder: its Files go over in slices
          else r = await call('open', { input, skipVisuals });
          const entries = new Map(r.entries.map(([path, size]) => [path, { size, read: async () => (await call('read', { path })).bytes, head: async (n) => (await call('head', { path, n })).bytes }]));
          const bundle = new Bundle({ name: r.name, kind: r.kind, source: r.source, entries, warnings: r.warnings });
          bundle.handOver = r.prefix ? async () => {
            const h = await call('handOver');
            activeHandedOver = true;
            scheduleIdleReclaim(1500);
            const preloaded = h.preloaded ?? [];
            const transfer = h.bytes ? [h.bytes.buffer] : [];
            for (const p of preloaded) if (p.bytes?.buffer && !transfer.includes(p.bytes.buffer)) transfer.push(p.bytes.buffer);
            return { bytes: h.bytes ?? null, file: h.file ?? null, prefix: h.prefix, preloaded, transfer };
          } : null;
          if (!bundle.handOver) { delete bundle.handOver; activeHandedOver = true; scheduleIdleReclaim(2500); }
          bundle.archive = r.prefix ? { prefix: r.prefix } : undefined;
          return { bundle, info: r.info, styles: r.styles, icon: r.iconBlob ? { blob: r.iconBlob, from: r.iconFrom, dark: r.iconDark ?? null } : null, iconWhy: r.iconWhy ?? [], where: 'helper Worker' };
        } catch (error) { if (error?.message !== 'no helper' && !/analysis helper failed/.test(error?.message ?? '')) throw error; }
      }
      const { analyzeBundle } = await import('./ios/analyze.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3'), { readAppIcon } = await import('./ios/app-icon.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3'), { launchStyles } = await import('./ios/launch-style.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3');
      const bundle = await openInput(input, { onProgress }), info = await analyzeBundle(bundle);
      const styles = skipVisuals ? null : await launchStyles(bundle).catch(() => null);
      const icon = skipVisuals ? { blob: null, why: [] } : await readAppIcon(bundle).catch((e) => ({ blob: null, why: [`the icon cannot be read (${e.message})`] }));
      return { bundle, info, styles, icon: icon?.blob ? { blob: icon.blob, from: icon.from, dark: icon.dark ?? null } : null, iconWhy: icon?.why ?? [], where: smallInline ? 'inline' : 'main thread' };
    },
  };
}
