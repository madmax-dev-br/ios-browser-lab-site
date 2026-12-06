// Pool of parallel guest-thread Workers sharing the process's SharedArrayBuffer WebAssembly.Memory.
// Active only when crossOriginIsolated === true and Arm64Memory.shared === true.
// Background threads (pthread_create / libdispatch) run their hot Wasm regions + pure-Wasm libSystem calls
// truly in parallel on separate CPU cores while the main thread runs on the engine Worker.

import { APKError } from './runtime/engine/apk-error.js?b=83d442cb8edc021bc841ca073996fbf4986aaf4d';
import { schedRuns } from './runtime/engine/threads.js?b=83d442cb8edc021bc841ca073996fbf4986aaf4d';

// The completion mailbox of a Worker (guest-thread-worker.mjs): 32 bytes of words, then the text of a trap
const MAILBOX_BYTES = 32 + 512, REASON_TRAP = -1, EPOCH = 6, TRAP_LEN = 7, TRAP_TEXT_AT = 32;

export function createGuestThreadPool(process, { count, query = '', onWake = null } = {}) {
  const mem = process?.memory, tier = mem?.tier;
  if (!mem?.shared || !tier?.shared || typeof Worker !== 'function' || typeof SharedArrayBuffer !== 'function') return null;
  const hw = typeof navigator === 'object' && Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 4;
  const n = Math.max(1, Math.min(4, count ?? Math.max(1, hw - 1)));
  const url = new URL('./guest-thread-worker.mjs?b=83d442cb8edc021bc841ca073996fbf4986aaf4d', import.meta.url);
  if (query) { for (const [k, v] of new URLSearchParams(query)) if (!url.searchParams.has(k)) url.searchParams.set(k, v); }
  const workers = [];
  const knownKeys = new Set();   // PC keys installed on the pool's Workers
  const activeByTid = new Map();
  let alive = true;
  const metrics = { workers: 0, dispatches: 0, completed: 0, instructions: 0, errors: 0, dropped: 0, resets: 0 };
  // Translations the engine dropped: the Workers' copies go too. The epoch in every mailbox changes at once (a running Worker stops before its next region);
  // the keys follow by message before any later 'install' or 'run' (flushDrops), and the Worker takes the new epoch with them.
  let epoch = 0, pendingDrops = [];
  const traps = [];   // a Worker's trap: thrown on the engine at the next poll (runOthers), which ends the run by name
  const bumpEpoch = () => { epoch = (epoch + 1) | 0; for (const slot of workers) Atomics.store(slot.mailboxI32, EPOCH, epoch); };
  function flushDrops() {
    if (!pendingDrops.length) return;
    const keys = pendingDrops; pendingDrops = [];
    for (const slot of workers) { if (!slot.ok) continue; try { slot.worker.postMessage({ op: 'drop', keys, epoch }); } catch { slot.ok = false; } }
  }

  const initConfig = {
    baseN: tier.baseN,
    chain: tier.chain,
    host: !!tier.host,
    bitmapLimit: tier.bitmapBytes - 16,
    hostKindAt: tier.hostKindAt,
    lockWaitersAt: tier.lockWaitersAt,
    defaultZoneAt: tier.defaultZoneAt,
    heapStateAt: tier.heapStateAt,
    mainThreadPort: tier.host?.mainThreadPort ?? 0,
    maxGuestPages: tier.maxGuestPages,
    maxStatePages: tier.maxStatePages,
    memSize: mem.size,
  };

  function reapSlot(slot) {
    if (!slot.thread) return false;
    if (Atomics.load(slot.mailboxI32, 0) !== 2) return false;
    const thread = slot.thread, S = slot.tierSlot;
    const pc = slot.mailboxF64[2];
    const steps = Atomics.load(slot.mailboxI32, 1) >>> 0;
    const writeMask = Atomics.load(slot.mailboxI32, 2), reason = Atomics.load(slot.mailboxI32, 3);
    const trapText = reason === REASON_TRAP ? new TextDecoder().decode(slot.mailboxU8.slice(TRAP_TEXT_AT, TRAP_TEXT_AT + Atomics.load(slot.mailboxI32, TRAP_LEN))) : null;
    Atomics.store(slot.mailboxI32, 0, 0);
    slot.thread = null;
    slot.tierSlot = -1;
    activeByTid.delete(thread.tid);
    tier.parallelActive = Math.max(0, (tier.parallelActive ?? 1) - 1);
    thread.cpu.onWorker = null;   // the registers are the engine's again
    tier.syncOut(thread.cpu, S, writeMask);
    thread.cpu.pc = pc;
    thread.cpu.steps += steps;
    tier.counters.executed += steps;
    tier.counters.parallelExecuted = (tier.counters.parallelExecuted ?? 0) + steps;
    tier.counters.parallelSlices = (tier.counters.parallelSlices ?? 0) + 1;
    metrics.completed++;
    metrics.instructions += steps;
    process.profiler?.parallelSlice?.(thread.cpu, performance.now() - slot.since, steps);   // the run's time profile: this thread's parallel wall time (macho/profile.js)
    if (trapText !== null) {   // the thread stays 'parallel' (not scheduled again) until the trap is thrown on the engine
      const where = process.describe?.(pc) ?? `0x${pc.toString(16)}`;
      traps.push(new APKError(`ARM64 translated code: thread ${thread.tid} trapped in WebAssembly on a parallel guest Worker in the region at ${where}: ${trapText} (the region had run in part, so the thread cannot resume)`, { kind: 'arm64-parallel-trap', tid: thread.tid, pc, trap: trapText }));
      metrics.errors++;
      onWake?.();
      return true;
    }
    if (thread.state === 'parallel') { thread.state = 'runnable'; thread.readySince = performance.now(); }   // the scheduler's ledger (engine/threads.js schedRuns)
    onWake?.();
    return true;
  }

  for (let i = 0; i < n; i++) {
    try {
      const w = new Worker(url, { type: 'module', name: `lab-guest-${i}` });
      const mailbox = new SharedArrayBuffer(MAILBOX_BYTES);
      const slot = { worker: w, mailbox, mailboxI32: new Int32Array(mailbox), mailboxF64: new Float64Array(mailbox), mailboxU8: new Uint8Array(mailbox), ready: false, ok: true, thread: null, tierSlot: -1 };
      w.onmessage = ({ data }) => {
        if (data?.op === 'ready') { slot.ready = true; return; }
        if (data?.op === 'done') reapSlot(slot);
      };
      w.onerror = () => {
        slot.ok = false;
        metrics.errors++;
        if (slot.thread) {
          const t = slot.thread;
          slot.thread = null; t.cpu.onWorker = null;
          activeByTid.delete(t.tid);
          tier.parallelActive = Math.max(0, (tier.parallelActive ?? 1) - 1);
          if (t.state === 'parallel') t.state = 'runnable';
          onWake?.();
        }
      };
      w.postMessage({ op: 'init', guestMemory: mem.wasmMemory, stateMemory: tier.state, mailbox, config: initConfig });
      workers.push(slot);
    } catch {
      break;
    }
  }
  if (!workers.length) return null;
  metrics.workers = workers.length;

  // Broadcast every newly compiled WebAssembly.Module to all guest-thread Workers.
  tier.onRegionKilled = (region) => {
    if (!alive) return;
    let known = false;
    for (const pc of region.starts) { const key = pc - tier.baseN, live = tier.entries.get(key); if (live?.region && live.region !== region && live.fn) continue; if (knownKeys.delete(key)) { pendingDrops.push(key); known = true; } }
    if (!known) return;   // never sent to the Workers (compiled before the pool, or still on its way)
    metrics.dropped++;
    bumpEpoch();
  };
  tier.onCodeCacheReset = () => {
    if (!alive) return;
    pendingDrops = []; knownKeys.clear(); metrics.resets++;
    bumpEpoch();
    for (const slot of workers) { if (!slot.ok) continue; try { slot.worker.postMessage({ op: 'clear', epoch }); } catch { slot.ok = false; } }
  };
  tier.onModuleCompiled = (mod, meta) => {
    if (!alive || !mod || !meta?.length) return;
    flushDrops();   // a key killed and compiled again: the drop must reach the Workers before the new install
    for (const m of meta) for (const s of m.starts) knownKeys.add(s - tier.baseN);
    for (const slot of workers) {
      if (!slot.ok) continue;
      try { slot.worker.postMessage({ op: 'install', mod, meta }); } catch { slot.ok = false; }
    }
  };

  const pool = {
    get size() { return workers.filter((w) => w.ok).length; },
    pollCompleted() {
      let nReaped = 0;
      for (const slot of workers) if (reapSlot(slot)) nReaped++;
      if (traps.length) throw traps.shift();
      return nReaped;
    },
    dispatch(thread) {
      if (!alive) return false;
      this.pollCompleted();
      flushDrops();
      if (activeByTid.has(thread.tid)) return true;
      const cpu = thread.cpu;
      // Ensure CPU is attached to the shared tier state slot.
      if (cpu.tier !== tier) {
        if (cpu.tierWanted !== false) {
          const S = tier.attach(cpu);
          if (S >= 0) { cpu.tier = tier; cpu.tierSlot = S; } else return false;
        } else return false;
      }
      const key = cpu.pc - tier.baseN;
      if (!knownKeys.has(key)) return false;
      const e = tier.entries.get(key);
      if (!e || e.fn === null) return false;
      let idle = null;
      for (const slot of workers) {
        if (slot.ok && slot.ready && !slot.thread) { idle = slot; break; }
      }
      if (!idle) return false;
      const S = cpu.tierSlot;
      // one executor per thread (macho engine/cpu.js run): a thread on the engine's JavaScript stack, or already on a Worker, is never handed to a Worker
      if ((cpu.engineDepth ?? 0) > 0 || cpu.onWorker || thread.state !== 'runnable') throw new APKError(`parallel guest threads: thread ${thread.tid} (${thread.state}) was about to run on a Worker while ${cpu.onWorker ? `Worker ${cpu.onWorker.worker} runs it` : (cpu.engineDepth ?? 0) > 0 ? 'the engine runs it' : 'it is not runnable'}`, { kind: 'arm64-threads', tid: thread.tid });
      tier.syncIn(cpu, S);
      cpu.onWorker = { tid: thread.tid, worker: workers.indexOf(idle) };
      thread.state = 'parallel'; schedRuns(thread);
      idle.thread = thread;
      idle.tierSlot = S;
      activeByTid.set(thread.tid, idle);
      idle.since = performance.now();
      tier.parallelActive = (tier.parallelActive ?? 0) + 1;
      metrics.dispatches++;
      Atomics.store(idle.mailboxI32, 0, 1);
      try {
        idle.worker.postMessage({ op: 'run', tid: thread.tid, slot: S, pc: cpu.pc, budget: 200000, memSize: mem.size });
        return true;
      } catch {
        Atomics.store(idle.mailboxI32, 0, 0);
        idle.thread = null; cpu.onWorker = null;
        idle.tierSlot = -1;
        activeByTid.delete(thread.tid);
        tier.parallelActive = Math.max(0, (tier.parallelActive ?? 1) - 1);
        thread.state = 'runnable';
        idle.ok = false;
        return false;
      }
    },
    stats() { return { ...metrics, alive: workers.filter((w) => w.ok).length, active: activeByTid.size }; },
    terminate() {
      if (!alive) return;
      alive = false;
      tier.onModuleCompiled = null; tier.onRegionKilled = null; tier.onCodeCacheReset = null;
      tier.parallelActive = 0;
      for (const slot of workers) {
        slot.ok = false;
        if (slot.thread && slot.thread.state === 'parallel') slot.thread.state = 'runnable';
        if (slot.thread) slot.thread.cpu.onWorker = null;
        slot.thread = null;
        try { slot.worker.terminate(); } catch { /* already stopped */ }
      }
      activeByTid.clear();
      knownKeys.clear();
      workers.length = 0;
    },
  };

  process.threads.setParallelPool(pool);
  return pool;
}
