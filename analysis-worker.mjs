// The page's helper Worker: everything that reads a whole app (the archive's bytes, its central directory, the executable and the embedded frameworks, Assets.car, the icon, the launch colours) happens here, never
// on the page's main thread, so that choosing a large app leaves the page responsive. The page keeps only the answers (the analysis, the icon, the entries' names and sizes) and asks for a file or for the
// archive's bytes (handed to the engine Worker by transfer, no copy) when it needs them.
//   page -> helper  { id, op: 'open', input } | { id, op: 'read', path } | { id, op: 'head', path, n } | { id, op: 'handOver' }
//   helper -> page  { id, ok, value } | { event: 'progress', ... }
import { openInput, BundleError, setRangeThreshold, readBundleURLSchemes } from './ios/bundle.mjs?b=d4cb581bd4ec44b5048aaf9dd63348e287fbcbd5';
import { analyzeBundle } from './ios/analyze.mjs?b=d4cb581bd4ec44b5048aaf9dd63348e287fbcbd5';
import { readAppIcon } from './ios/app-icon.mjs?b=d4cb581bd4ec44b5048aaf9dd63348e287fbcbd5';
import { launchStyles } from './ios/launch-style.mjs?b=d4cb581bd4ec44b5048aaf9dd63348e287fbcbd5';

let bundle = null; const staged = []; { const t = new URLSearchParams(self.location.search).get('rt'); if (t !== null) setRangeThreshold(Number(t)); }
const progress = (p) => postMessage({ event: 'progress', ...p });
const ops = {
  urlSchemes({ input }) { return readBundleURLSchemes(input); },
  /** A folder's Files arrive in slices (serializing 2,500 File objects in one message holds the page's thread for 150 ms). */
  async stage({ files }) { staged.push(...files); return staged.length; },
  async open({ input, staged: useStaged }) {
    if (useStaged) { input = staged.splice(0); }
    bundle = null; progress({ phase: 'start' });
    const b = await openInput(input, { onProgress: progress }); bundle = b;
    progress({ phase: 'analyse', files: b.entries.size });
    const info = await analyzeBundle(b);
    const styles = await launchStyles(b).catch(() => null), icon = await readAppIcon(b).catch(() => null);
    return { info, styles, iconBlob: icon?.blob ?? null, iconFrom: icon?.from ?? null, name: b.name, kind: b.kind, source: b.source, warnings: b.warnings, prefix: b.archive?.prefix ?? null, entries: [...b.entries].map(([path, e]) => [path, e.size]) };
  },
  async read({ path }) { const bytes = await bundle.read(path); return { bytes, transfer: [bytes.buffer] }; },
  async head({ path, n }) { const bytes = await bundle.readHead(path, n); return { bytes, transfer: [bytes.buffer] }; },
  async handOver() { if (!bundle?.handOver) return null; const h = await bundle.handOver(); return { bytes: h.bytes ?? null, file: h.file ?? null, prefix: h.prefix, transfer: h.transfer ?? [] }; },
};
self.onmessage = async ({ data: { id, op, ...args } }) => {
  try { const r = await ops[op](args), transfer = (r && typeof r === 'object' ? r.transfer : null) ?? []; if (r && typeof r === 'object' && 'transfer' in r) delete r.transfer; postMessage({ id, ok: true, value: r }, transfer); }
  catch (error) { postMessage({ id, ok: false, error: { name: error?.name ?? 'Error', message: error?.message ?? String(error), code: error?.code ?? null, isBundleError: error instanceof BundleError, stack: error?.stack ?? null } }); }
};
