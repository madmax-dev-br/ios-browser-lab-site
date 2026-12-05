// Background ARM64 -> WebAssembly compiler Worker (no COOP/COEP required).
// Runs discover() + compileRegion() + moduleBytesMany() + WebAssembly.compile() over small transferred
// code windows (32-512 KiB) in parallel across CPU cores so the engine Worker never stalls on JIT emission.
import { compileEntriesInWindow } from './runtime/engine/translate.js?b=f7907806f1d6b7dbed31b09e7067c75d16857b48';

let canTransferModule = true;

self.onmessage = async ({ data }) => {
  const { id, op } = data ?? {};
  if (op === 'ping') { postMessage({ id, ok: true }); return; }
  if (op !== 'compile') return;
  const t0 = performance.now();
  try {
    const { entries, windows, config, epoch } = data;
    const { wasmBytes, regions, failed } = compileEntriesInWindow(entries, windows, config);
    if (!wasmBytes) {
      postMessage({ id, epoch, mod: null, regions, failed, compileMs: performance.now() - t0 });
      return;
    }
    let mod = null;
    if (canTransferModule) {
      try { mod = await WebAssembly.compile(wasmBytes); } catch { mod = null; }
    }
    if (mod) {
      try {
        postMessage({ id, epoch, mod, regions, failed, compileMs: performance.now() - t0 });
        return;
      } catch {
        // Older browser that cannot structured-clone WebAssembly.Module between Workers: fall back to transferring raw bytes.
        canTransferModule = false;
      }
    }
    postMessage({ id, epoch, mod: null, wasmBytes, regions, failed, compileMs: performance.now() - t0 }, [wasmBytes.buffer]);
  } catch (error) {
    postMessage({ id, epoch: data?.epoch ?? 0, error: String(error?.message ?? error) });
  }
};
