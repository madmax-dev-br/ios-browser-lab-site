// The page's helper Worker: everything that reads a whole app (the archive's bytes, its central directory, the executable and the embedded frameworks, Assets.car, the icon, the launch colours) happens here, never
// on the page's main thread, so that choosing a large app leaves the page responsive. The page keeps only the answers (the analysis, the icon, the entries' names and sizes) and asks for a file or for the
// archive's bytes (handed to the engine Worker by transfer, no copy) when it needs them.
//   page -> helper  { id, op: 'open', input } | { id, op: 'read', path } | { id, op: 'head', path, n } | { id, op: 'handOver' }
//   helper -> page  { id, ok, value } | { event: 'progress', ... }
import { openInput, BundleError, setRangeThreshold, readBundleURLSchemes } from './ios/bundle.mjs?b=fa8a318b9a19fd931988ec4fb8e319cffbcc9d70';
import { analyzeBundle } from './ios/analyze.mjs?b=fa8a318b9a19fd931988ec4fb8e319cffbcc9d70';
import { readAppIcon } from './ios/app-icon.mjs?b=fa8a318b9a19fd931988ec4fb8e319cffbcc9d70';
import { launchStyles } from './ios/launch-style.mjs?b=fa8a318b9a19fd931988ec4fb8e319cffbcc9d70';

let bundle = null, preloadedForHandOver = []; const staged = []; { const t = new URLSearchParams(self.location.search).get('rt'); if (t !== null) setRangeThreshold(Number(t)); }
const PRELOAD_HANDOVER_MAX = 64 * 1048576;
const progress = (p) => postMessage({ event: 'progress', ...p });
const ops = {
  urlSchemes({ input }) { return readBundleURLSchemes(input); },
  /** A folder's Files arrive in slices (serializing 2,500 File objects in one message holds the page's thread for 150 ms). */
  async stage({ files }) { staged.push(...files); return staged.length; },
  async open({ input, staged: useStaged, skipVisuals = false }) {
    if (useStaged) { input = staged.splice(0); }
    bundle = null; preloadedForHandOver = []; progress({ phase: 'start' });
    const b = await openInput(input, { onProgress: progress }); bundle = b;
    progress({ phase: 'analyse', files: b.entries.size });
    // the analysis, the launch colours and the icon each read Info.plist and Assets.car: within this open each is read (and expanded) once, and Assets.car is parsed at most once.
    // Deflated entries already expanded during analysis (executable, Assets.car, Info.plist) are kept (up to 64 MiB) and transferred zero-copy to the engine Worker in handOver().
    const memo = new Map(), preloadMap = new Map(); let preloadBytes = 0;
    const view = Object.create(b);
    view.read = (path) => {
      const keepInMemo = path === 'Assets.car' || path === 'Info.plist';
      if (keepInMemo && memo.has(path)) return memo.get(path);
      const p = b.read(path).then((bytes) => {
        const meta = b.entryMeta?.(path);
        if (meta && meta.method === 8 && meta.crc !== null && !preloadMap.has(path) && bytes.length <= PRELOAD_HANDOVER_MAX && preloadBytes + bytes.length <= PRELOAD_HANDOVER_MAX) {
          preloadMap.set(path, { relPath: path, crc: meta.crc, size: meta.size, bytes });
          preloadBytes += bytes.length;
        }
        return bytes;
      });
      if (keepInMemo) memo.set(path, p);
      return p;
    };
    let carPromise = null; view.openCar = async () => (carPromise ??= (async () => { const { openCar } = await import('./engines/binary/runtime/assetscar/reader/car.mjs?b=fa8a318b9a19fd931988ec4fb8e319cffbcc9d70'); return openCar(await view.read('Assets.car')); })());
    const info = await analyzeBundle(view);
    const [styles, icon] = skipVisuals
      ? [null, { blob: null, why: [] }]
      : await Promise.all([
          launchStyles(view).catch(() => null),
          readAppIcon(view).catch((e) => ({ blob: null, why: [`the icon cannot be read (${e.message})`] })),
        ]);
    memo.clear();
    preloadedForHandOver = [...preloadMap.values()];
    return { info, styles, iconBlob: icon?.blob ?? null, iconFrom: icon?.from ?? null, iconDark: icon?.dark ?? null, iconWhy: icon?.why ?? [], name: b.name, kind: b.kind, source: b.source, warnings: b.warnings, prefix: b.archive?.prefix ?? null, entries: [...b.entries].map(([path, e]) => [path, e.size]) };
  },
  async read({ path }) { const bytes = await bundle.read(path); return { bytes, transfer: [bytes.buffer] }; },
  async head({ path, n }) { const bytes = await bundle.readHead(path, n); return { bytes, transfer: [bytes.buffer] }; },
  async handOver() {
    if (!bundle?.handOver) return null;
    const h = await bundle.handOver();
    const preloaded = preloadedForHandOver; preloadedForHandOver = [];
    const transfer = [...(h.transfer ?? [])];
    for (const p of preloaded) if (p.bytes?.buffer && !transfer.includes(p.bytes.buffer)) transfer.push(p.bytes.buffer);
    return { bytes: h.bytes ?? null, file: h.file ?? null, prefix: h.prefix, preloaded, transfer };
  },
};
self.onmessage = async ({ data: { id, op, ...args } }) => {
  try { const r = await ops[op](args), transfer = (r && typeof r === 'object' ? r.transfer : null) ?? []; if (r && typeof r === 'object' && 'transfer' in r) delete r.transfer; postMessage({ id, ok: true, value: r }, transfer); }
  catch (error) { postMessage({ id, ok: false, error: { name: error?.name ?? 'Error', message: error?.message ?? String(error), code: error?.code ?? null, isBundleError: error instanceof BundleError, stack: error?.stack ?? null } }); }
};
