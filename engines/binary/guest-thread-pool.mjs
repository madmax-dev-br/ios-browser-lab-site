// Pool of parallel guest-thread Workers sharing the process's SharedArrayBuffer WebAssembly.Memory.
// Active only when crossOriginIsolated === true and Arm64Memory.shared === true.
// Background threads (pthread_create / libdispatch) run their hot Wasm regions + pure-Wasm libSystem calls
// truly in parallel on separate CPU cores while the main thread runs on the engine Worker.

export function createGuestThreadPool(process, { count, query = '', onWake = null } = {}) {
  const mem = process?.memory, tier = mem?.tier;
  if (!mem?.shared || !tier?.shared || typeof Worker !== 'function' || typeof SharedArrayBuffer !== 'function') return null;
  const hw = typeof navigator === 'object' && Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 4;
  const n = Math.max(1, Math.min(4, count ?? Math.max(1, hw - 1)));
  const url = new URL('./guest-thread-worker.mjs?b=86bb584ba01d661847433957c947f0378b069609', import.meta.url);
  if (query) { for (const [k, v] of new URLSearchParams(query)) if (!url.searchParams.has(k)) url.searchParams.set(k, v); }
  const workers = [];
  const knownKeys = new Set();   // PC keys installed on the pool's Workers
  const activeByTid = new Map();
  let alive = true;
  const metrics = { workers: 0, dispatches: 0, completed: 0, instructions: 0, errors: 0 };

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
    const writeMask = Atomics.load(slot.mailboxI32, 2);
    Atomics.store(slot.mailboxI32, 0, 0);
    slot.thread = null;
    slot.tierSlot = -1;
    activeByTid.delete(thread.tid);
    tier.parallelActive = Math.max(0, (tier.parallelActive ?? 1) - 1);
    tier.syncOut(thread.cpu, S, writeMask);
    thread.cpu.pc = pc;
    thread.cpu.steps += steps;
    tier.counters.executed += steps;
    tier.counters.parallelExecuted = (tier.counters.parallelExecuted ?? 0) + steps;
    tier.counters.parallelSlices = (tier.counters.parallelSlices ?? 0) + 1;
    metrics.completed++;
    metrics.instructions += steps;
    process.profiler?.parallelSlice?.(thread.cpu, performance.now() - slot.since, steps);   // the run's time profile: this thread's parallel wall time (macho/profile.js)
    if (thread.state === 'parallel') thread.state = 'runnable';
    onWake?.();
    return true;
  }

  for (let i = 0; i < n; i++) {
    try {
      const w = new Worker(url, { type: 'module', name: `lab-guest-${i}` });
      const mailbox = new SharedArrayBuffer(32);
      const slot = { worker: w, mailbox, mailboxI32: new Int32Array(mailbox), mailboxF64: new Float64Array(mailbox), ready: false, ok: true, thread: null, tierSlot: -1 };
      w.onmessage = ({ data }) => {
        if (data?.op === 'ready') { slot.ready = true; return; }
        if (data?.op === 'done') reapSlot(slot);
      };
      w.onerror = () => {
        slot.ok = false;
        metrics.errors++;
        if (slot.thread) {
          const t = slot.thread;
          slot.thread = null;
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
  tier.onModuleCompiled = (mod, meta) => {
    if (!alive || !mod || !meta?.length) return;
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
      return nReaped;
    },
    dispatch(thread) {
      if (!alive) return false;
      this.pollCompleted();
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
      tier.syncIn(cpu, S);
      thread.state = 'parallel';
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
        idle.thread = null;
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
      tier.onModuleCompiled = null;
      tier.parallelActive = 0;
      for (const slot of workers) {
        slot.ok = false;
        if (slot.thread && slot.thread.state === 'parallel') slot.thread.state = 'runnable';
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
