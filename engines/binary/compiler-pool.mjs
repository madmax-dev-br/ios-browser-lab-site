// Pool of nested compiler Workers inside the binary engine Worker (?engine-query=tcompile=worker; off by default: the tier translates on its own thread).
// Works without COOP/COEP (including GitHub Pages): posts the blocks of hot regions (found by the tier on its thread) and receives their bodies and the
// compiled WebAssembly.Module back (compiler-worker.mjs, engine/translate.js compileBlocksBatch).

export function createCompilerPool({ count, query = '' } = {}) {
  if (typeof Worker !== 'function') return null;
  const hw = typeof navigator === 'object' && Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 4;
  const n = Math.max(1, Math.min(4, count ?? Math.max(2, hw - 1)));
  const url = new URL('./compiler-worker.mjs?b=acf0330140604824b11c5ee47e0ccc05a7c6ffe2', import.meta.url);
  if (query) { for (const [k, v] of new URLSearchParams(query)) if (!url.searchParams.has(k)) url.searchParams.set(k, v); }
  const workers = [];
  const pending = new Map();
  let nextId = 1, alive = true, totalInFlight = 0;
  const maxInFlight = n * 3;
  const metrics = { workers: 0, submitted: 0, completed: 0, errors: 0 };

  for (let i = 0; i < n; i++) {
    try {
      const w = new Worker(url, { type: 'module', name: `lab-compiler-${i}` });
      const slot = { worker: w, inFlight: 0, ok: true };
      w.onmessage = ({ data }) => {
        const cb = pending.get(data?.id);
        if (!cb) return;
        pending.delete(data.id);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
        totalInFlight = Math.max(0, totalInFlight - 1);
        if (data.error) metrics.errors++;
        else metrics.completed++;
        cb(data);
      };
      w.onerror = () => {
        slot.ok = false;
        metrics.errors++;
      };
      workers.push(slot);
    } catch {
      break;
    }
  }
  if (!workers.length) return null;
  metrics.workers = workers.length;

  return {
    get size() { return workers.filter((w) => w.ok).length; },
    canAccept() {
      if (!alive || totalInFlight >= maxInFlight) return false;
      return workers.some((w) => w.ok);
    },
    submit(payload, transfers, onDone) {
      if (!alive || totalInFlight >= maxInFlight) return false;
      let best = null;
      for (const slot of workers) {
        if (!slot.ok) continue;
        if (!best || slot.inFlight < best.inFlight) best = slot;
      }
      if (!best) return false;
      const id = nextId++;
      pending.set(id, onDone);
      best.inFlight++;
      totalInFlight++;
      metrics.submitted++;
      try {
        best.worker.postMessage({ id, op: 'compile', ...payload }, transfers ?? []);
        return true;
      } catch {
        pending.delete(id);
        best.inFlight = Math.max(0, best.inFlight - 1);
        totalInFlight = Math.max(0, totalInFlight - 1);
        best.ok = false;
        metrics.errors++;
        return false;
      }
    },
    stats() { return { ...metrics, alive: workers.filter((w) => w.ok).length, inFlight: totalInFlight }; },
    terminate() {
      if (!alive) return;
      alive = false;
      pending.clear();
      totalInFlight = 0;
      for (const slot of workers) {
        slot.ok = false;
        try { slot.worker.terminate(); } catch { /* already stopped */ }
      }
      workers.length = 0;
    },
  };
}
