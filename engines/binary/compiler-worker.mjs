// A compiler Worker (no COOP/COEP required; the page's ?engine-query=tcompile=worker): the engine Worker's tier finds a hot region's blocks itself (discover,
// with what its interpreter ran) and posts them here; this Worker makes their bodies and module (compileBlocksBatch: the same bytes the tier makes on its own
// thread) and compiles the module, then posts the module and the bodies back.
import { compileBlocksBatch } from './runtime/engine/translate.js?b=07ef13a7acb2b97d48ce626e663d0b86ef902b9a';

let canTransferModule = true;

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
      try { postMessage({ id, mod, bodies, writeMasks, compileMs: performance.now() - t0 }, transfer); return; } catch { canTransferModule = false; }   // a browser that cannot clone a WebAssembly.Module between Workers: the bytes instead
    }
    postMessage({ id, mod: null, wasmBytes, bodies, writeMasks, compileMs: performance.now() - t0 }, [wasmBytes.buffer, ...transfer]);
  } catch (error) {
    postMessage({ id, error: String(error?.message ?? error) });
  }
};
