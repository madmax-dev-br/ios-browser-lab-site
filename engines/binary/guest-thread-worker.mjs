// Parallel guest-thread Worker (requires crossOriginIsolated + SharedArrayBuffer).
// Executes translated ARM64 Wasm regions + pure-Wasm libSystem fast paths (malloc/free/memcpy/locks/mutexes)
// for background guest threads (pthread_create / libdispatch) truly in parallel on separate CPU cores over
// the process's shared WebAssembly.Memory (guestMemory + stateMemory).
// Any non-Wasm JS host call, cold untranslated address, or bail exits cleanly back to the owning engine Worker.
import { buildWasmHost } from './runtime/engine/wasm-host.js?b=635d95411e0452ba36de26ff4a56e55df2ca8906';
import { fma as fmaJs, fmaf as fmafJs } from './runtime/engine/fma.js?b=635d95411e0452ba36de26ff4a56e55df2ca8906';

const SCNT = 784, SREASON = 788, SDIRTY = 840;
// Completion mailbox layout (SharedArrayBuffer of MAILBOX_BYTES, guest-thread-pool.mjs):
//   i32[0] = status (0 = idle, 1 = running, 2 = done)
//   i32[1] = steps executed
//   i32[2] = writeMask
//   i32[3] = reason (REASON_TRAP: the WebAssembly trapped; the message is at TRAP_TEXT_AT, its length in i32[7])
//   f64[2] (byte 16..23) = final pc
//   i32[6] = the pool's code epoch: it changes when the engine drops translations (a region killed after its code changed, a code-cache reset); a Worker
//            whose copy is older (seenEpoch, set by the 'drop' / 'clear' message that follows) runs no region of its own map until that message comes
const REASON_TRAP = -1, EPOCH = 6, TRAP_LEN = 7, TRAP_TEXT_AT = 32;
let guestMemory = null, stateMemory = null, stateI32 = null;
let sizeGlobal = null, table = null, imports = null, baseN = 0;
let mailboxI32 = null, mailboxF64 = null, mailboxU8 = null, seenEpoch = 0;
const entries = new Map();   // (pc - baseN) -> { fn, index, writeMask }

self.onmessage = ({ data }) => {
  const op = data?.op;
  if (op === 'init') {
    guestMemory = data.guestMemory;
    stateMemory = data.stateMemory;
    stateI32 = new Int32Array(stateMemory.buffer);
    mailboxI32 = new Int32Array(data.mailbox);
    mailboxF64 = new Float64Array(data.mailbox);
    mailboxU8 = new Uint8Array(data.mailbox);
    const cfg = data.config;
    baseN = cfg.baseN;
    sizeGlobal = new WebAssembly.Global({ value: 'i64', mutable: true }, BigInt(cfg.memSize));
    imports = { m: { g: guestMemory, s: stateMemory, z: sizeGlobal, fm: fmaJs, ff: fmafJs } };
    if (cfg.chain) {
      table = new WebAssembly.Table({ element: 'anyfunc', initial: 0 });
      imports.m.t = table;
    }
    if (cfg.host) {
      // Pure-Wasm libSystem runs directly inside this Worker; any non-Wasm JS host call returns 1 (exit Wasm back to engine Worker).
      const exitToEngine = () => 1;
      const wasmHost = buildWasmHost({
        guestMemory, stateMemory, sizeGlobal, jsFallback: exitToEngine,
        baseN: cfg.baseN, bitmapLimit: cfg.bitmapLimit, hostKindAt: cfg.hostKindAt,
        lockWaitersAt: cfg.lockWaitersAt, defaultZoneAt: cfg.defaultZoneAt,
        heapStateAt: cfg.heapStateAt, mainThreadPort: cfg.mainThreadPort ?? 0,
        shared: true, maxGuestPages: cfg.maxGuestPages, maxStatePages: cfg.maxStatePages,
      });
      imports.m.h = wasmHost ?? exitToEngine;
    }
    postMessage({ op: 'ready' });
    return;
  }

  if (op === 'install') {
    if (!imports || !data.mod) return;
    try {
      const exports = new WebAssembly.Instance(data.mod, imports).exports;
      for (const m of data.meta) {
        const fn = exports[`f${m.fnIndex}`];
        if (!fn) continue;
        if (table && Number.isInteger(m.tableIndex)) {
          if (table.length <= m.tableIndex) table.grow(m.tableIndex + 1 - table.length);
          table.set(m.tableIndex, fn);
        }
        for (let idx = 0; idx < m.starts.length; idx++) {
          entries.set(m.starts[idx] - baseN, { fn, index: idx, writeMask: m.writeMask });
        }
      }
    } catch { /* ignore stale or incompatible module */ }
    return;
  }

  if (op === 'drop') {   // regions the engine killed: never run again from this Worker's map (chained calls to them already miss: the engine cleared the cache)
    for (const key of data.keys) entries.delete(key);
    seenEpoch = data.epoch;
    return;
  }

  if (op === 'clear') {
    entries.clear();
    if (data.epoch !== undefined) seenEpoch = data.epoch;
    if (table) { table = new WebAssembly.Table({ element: 'anyfunc', initial: 0 }); imports.m.t = table; }
    return;
  }

  if (op === 'run') {
    const { tid, slot, pc: startPc, budget, memSize } = data;
    sizeGlobal.value = BigInt(memSize);
    const cntAt = (slot + SCNT) >> 2, reasonAt = (slot + SREASON) >> 2, dirtyAt = (slot + SDIRTY) >> 2;
    let pc = startPc, total = 0, mask = 0, reason = 0;
    try {
      let e = entries.get(pc - baseN);
      while (e && total < budget && Atomics.load(mailboxI32, EPOCH) === seenEpoch) {
        const allowed = budget - total;
        stateI32[cntAt] = 0;
        const npc = e.fn(slot, e.index, allowed);
        const n = stateI32[cntAt];
        total += n;
        mask |= e.writeMask;
        pc = npc;
        reason = stateI32[reasonAt];
        if (reason !== 0) break;
        e = entries.get(npc - baseN);
      }
      mask |= stateI32[dirtyAt];
    } catch (err) {
      // A trap inside a region (the registers may already be stored for a later instruction and memory already changed): the run cannot go on from any
      // pc, so the engine stops it by name with this message (guest-thread-pool.mjs reapSlot), instead of running the region again from its entry.
      reason = REASON_TRAP;
      const text = new TextEncoder().encode(String(err?.message ?? err).slice(0, 400)), n = Math.min(text.length, mailboxU8.length - TRAP_TEXT_AT);
      mailboxU8.set(text.subarray(0, n), TRAP_TEXT_AT);
      Atomics.store(mailboxI32, TRAP_LEN, n);
    }
    // Publish completion atomically in the per-Worker SharedArrayBuffer mailbox (allows both async onmessage and sync reaping).
    mailboxF64[2] = pc;
    Atomics.store(mailboxI32, 1, total | 0);
    Atomics.store(mailboxI32, 2, mask | 0);
    Atomics.store(mailboxI32, 3, reason | 0);
    Atomics.store(mailboxI32, 0, 2);
    Atomics.notify(mailboxI32, 0);
    postMessage({ op: 'done', tid });
  }
};
