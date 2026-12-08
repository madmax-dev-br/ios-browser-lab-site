// A compiler Worker (no COOP/COEP required; the page's ?engine-query=tcompile=worker): the engine Worker's tier finds a hot region's blocks itself (discover,
// with what its interpreter ran) and posts them here; this Worker makes their bodies and module (compileBlocksBatch: the same bytes the tier makes on its own
// thread) and compiles the module, then posts the module and the bodies back.
// ?engine-query=tcompile=worker&tprewarm=1 (off by default): before posting the module, this Worker calls each region once with an allowance of 0, on an instance
// of its own over empty memories (the region refuses the entry, engine/translate.js budgetEdges, or bails at its first block: nothing of the run's is touched),
// so that the browser's lazy compilation of each function (Liftoff, on its first call) happens here; a module posted to another Worker shares its compiled code.
import { compileBlocksBatch } from './runtime/engine/translate.js?b=5e5f6b6e0584aeecae885753845cfd8b3c234804';

let canTransferModule = true;
const prewarm = new URLSearchParams(self.location.search).get('tprewarm') === '1';
let dummy = null;
/** Calls every region of `mod` once (allowance 0) on throwaway memories: the number called. Never with a shared-memory module (its imports need SharedArrayBuffer). */
function prewarmModule(mod, count, config) {
  if (config?.shared || config?.module?.shared) return 0;
  dummy ??= { g: new WebAssembly.Memory({ address: 'i64', initial: 1n }), s: new WebAssembly.Memory({ initial: 1 }), z: new WebAssembly.Global({ value: 'i64', mutable: true }, 0n), t: new WebAssembly.Table({ element: 'anyfunc', initial: 0 }), h: () => 1, fm: () => 0, ff: () => 0 };
  const exports = new WebAssembly.Instance(mod, { m: dummy }).exports;
  let n = 0; for (let i = 0; i < count; i++) { try { exports[`f${i}`](64, 0, 0); } catch { /* a trap on the empty memories: compiled all the same */ } n++; }
  return n;
}

self.onmessage = async ({ data }) => {
  const { id, op } = data ?? {};
  if (op === 'ping') { postMessage({ id, ok: true }); return; }
  if (op !== 'compile') return;
  const t0 = performance.now();
  try {
    const { bodies, writeMasks, wasmBytes } = compileBlocksBatch(data.list, data.config);
    const transfer = bodies.map((b) => b.buffer);
    let mod = null;
    if (canTransferModule) { try { mod = await WebAssembly.compile(wasmBytes); } catch { mod = null; } }
    if (mod) {
      let prewarmed = 0, prewarmMs = 0;
      if (prewarm) { const t1 = performance.now(); try { prewarmed = prewarmModule(mod, bodies.length, data.config); } catch { prewarmed = 0; } prewarmMs = performance.now() - t1; }
      try { postMessage({ id, mod, bodies, writeMasks, compileMs: performance.now() - t0, prewarmed, prewarmMs }, transfer); return; } catch { canTransferModule = false; }   // a browser that cannot clone a WebAssembly.Module between Workers: the bytes instead
    }
    postMessage({ id, mod: null, wasmBytes, bodies, writeMasks, compileMs: performance.now() - t0 }, [wasmBytes.buffer, ...transfer]);
  } catch (error) {
    postMessage({ id, error: String(error?.message ?? error) });
  }
};
