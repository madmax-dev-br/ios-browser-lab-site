// Pool of parallel guest-thread Workers sharing the process's SharedArrayBuffer WebAssembly.Memory.
// Active only when crossOriginIsolated === true and Arm64Memory.shared === true.
// Background threads (pthread_create / libdispatch) run their hot Wasm regions + pure-Wasm libSystem calls
// truly in parallel on separate CPU cores while the main thread runs on the engine Worker.

import { APKError } from './runtime/engine/apk-error.js?b=20e32e6ac7e9e8eff4caa297b077e373a8e19cfb';
import { schedRuns } from './runtime/engine/threads.js?b=20e32e6ac7e9e8eff4caa297b077e373a8e19cfb';

// The mailbox of a Worker (guest-thread-worker.mjs, which lists the layout): the completion words, the run the engine hands over (CMD and its arguments, no
// message: a Worker between slices waits on EVT with Atomics.wait), the count of messages sent (installs, drops, clears: a Worker takes them before a run),
// then the text of a trap
const REASON_TRAP = -1, EPOCH = 6, TRAP_LEN = 7, CMD = 8, SENT = 9, EVT = 11, RUN_TID = 12, RUN_SLOT = 13, RUN_BUDGET = 14, RUN_PC_F64 = 8, RUN_MEMSIZE_F64 = 9;
const TRAP_TEXT_AT = 80, MAILBOX_BYTES = TRAP_TEXT_AT + 512;
// A thread whose slices on a Worker end after few instructions (a lab function every few hundred: string formatting, the run loop's calls) gains nothing there:
// each trip costs the engine the hand-over and the reap and the thread a Worker's wake-up. Below PAR_MIN instructions a trip (a moving average) it runs on the
// engine, and every PROBE_EVERY-th chance it tries a Worker again (its code may have moved on to a loop that stays in WebAssembly).
const PAR_MIN = 5000, PROBE_EVERY = 32, TRIP_BUDGET = 4000000;

export function createGuestThreadPool(process, { count, query = '', onWake = null } = {}) {
  const mem = process?.memory, tier = mem?.tier;
  if (!mem?.shared || !tier?.shared || typeof Worker !== 'function' || typeof SharedArrayBuffer !== 'function') return null;
  const hw = typeof navigator === 'object' && Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 4;
  const asked = Number(new URLSearchParams(query).get('guestworkers'));   // ?engine-query=guestworkers=N: an investigation's pool size (1..16)
  const n = Number.isInteger(asked) && asked > 0 ? Math.min(16, asked) : Math.max(1, Math.min(4, count ?? Math.max(1, hw - 1)));
  const url = new URL('./guest-thread-worker.mjs?b=20e32e6ac7e9e8eff4caa297b077e373a8e19cfb', import.meta.url);
  if (query) { for (const [k, v] of new URLSearchParams(query)) if (!url.searchParams.has(k)) url.searchParams.set(k, v); }
  const workers = [];
  const knownKeys = new Set();   // PC keys installed on the pool's Workers
  const activeByTid = new Map();
  let alive = true;
  const metrics = { workers: 0, dispatches: 0, completed: 0, instructions: 0, errors: 0, dropped: 0, resets: 0 };
  // Translations the engine dropped: the Workers' copies go too. The epoch in every mailbox changes at once (a running Worker stops before its next region);
  // the keys follow by message before any later 'install' or 'run' (flushDrops), and the Worker takes the new epoch with them.
  let epoch = 0, pendingDrops = [];
  // the doorbell: every Worker adds one and notifies when it finishes a slice, so the engine can wait for the first of them (waitCompletion) without a message
  const doorbell = new Int32Array(new SharedArrayBuffer(4));
  const traps = [];   // a Worker's trap: thrown on the engine at the next poll (runOthers), which ends the run by name
  const bumpEpoch = () => { epoch = (epoch + 1) | 0; for (const slot of workers) Atomics.store(slot.mailboxI32, EPOCH, epoch); };
  // a message to a Worker: counted (SENT) and announced (EVT), so a Worker waiting between slices goes back to its event loop for it before any later run
  const post = (slot, message) => {
    try { slot.worker.postMessage(message); } catch { slot.ok = false; return; }
    Atomics.add(slot.mailboxI32, SENT, 1); Atomics.add(slot.mailboxI32, EVT, 1); Atomics.notify(slot.mailboxI32, EVT);
  };
  function flushDrops() {
    if (!pendingDrops.length) return;
    const keys = pendingDrops; pendingDrops = [];
    for (const slot of workers) if (slot.ok) post(slot, { op: 'drop', keys, epoch });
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
    thread.cpu.addSteps(steps);   // the CPU's count and the steps ledger the guest clock reads (engine/clock.js)
    thread.parSteps = thread.parSteps === undefined ? steps : thread.parSteps * 0.75 + steps * 0.25;   // instructions per trip (worth)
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
        if (data?.op === 'ready') slot.ready = true;   // a finished slice is seen by polling (pollCompleted) or waited for (waitCompletion): no message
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
      w.postMessage({ op: 'init', guestMemory: mem.wasmMemory, stateMemory: tier.state, mailbox, doorbell: doorbell.buffer, config: initConfig });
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
    for (const slot of workers) if (slot.ok) post(slot, { op: 'clear', epoch });
  };
  tier.onModuleCompiled = (mod, meta) => {
    if (!alive || !mod || !meta?.length) return;
    flushDrops();   // a key killed and compiled again: the drop must reach the Workers before the new install
    for (const m of meta) for (const s of m.starts) knownKeys.add(s - tier.baseN);
    for (const slot of workers) if (slot.ok) post(slot, { op: 'install', mod, meta });
  };

  // a pc a Worker can start a slice at: the entry of a region the Workers have (installed in every Worker) and the engine still has compiled
  const canTake = (pc) => { const key = pc - tier.baseN; if (!knownKeys.has(key)) return false; const e = tier.entries.get(key); return e !== undefined && e.fn !== null; };
  const pool = {
    canTake,
    get size() { return workers.filter((w) => w.ok).length; },
    /** Workers free for a slice now (engine/threads.js runOthers: a thread that cannot go to one yet gets a short hop on the engine, then goes). */
    get idle() { if (!alive) return 0; let k = 0; for (const slot of workers) if (slot.ok && slot.ready && (!slot.thread || Atomics.load(slot.mailboxI32, 0) === 2)) k++; return k; },
    /** Is a trip to a Worker worth it for this thread now (its recent trips ran PAR_MIN instructions or more; otherwise a probe now and then)? */
    worth(thread) { const s = thread.parSteps; if (s === undefined || s >= PAR_MIN) return true; thread.parProbe = (thread.parProbe ?? 0) + 1; return thread.parProbe % PROBE_EVERY === 0; },
    /** A hop on the engine (engine/threads.js runOthers) ended where no Worker can take the thread: counted as a trip of no instructions. */
    missed(thread) { thread.parSteps = (thread.parSteps ?? PAR_MIN) * 0.75; },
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
      if (!canTake(cpu.pc)) return false;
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
      // the run, by the mailbox: its arguments, then CMD and EVT (a message per slice cost the engine 3 to 8 us of postMessage and the Worker a task)
      const I = idle.mailboxI32;
      I[RUN_TID] = thread.tid; I[RUN_SLOT] = S; I[RUN_BUDGET] = TRIP_BUDGET; idle.mailboxF64[RUN_PC_F64] = cpu.pc; idle.mailboxF64[RUN_MEMSIZE_F64] = mem.size;
      Atomics.store(I, 0, 1); Atomics.store(I, CMD, 1); Atomics.add(I, EVT, 1); Atomics.notify(I, EVT);
      return true;
    },
    /** The engine has nothing to run but threads on Workers: it sleeps until one of them finishes a slice, at most `ms` (Atomics.wait: the engine is a Worker).
     *  True when a slice is done (reaped at the next pollCompleted). */
    waitCompletion(ms) {
      if (!alive || activeByTid.size === 0 || !(ms > 0)) return false;
      const seen = Atomics.load(doorbell, 0);
      for (const slot of workers) if (slot.thread && Atomics.load(slot.mailboxI32, 0) === 2) return true;
      try { return Atomics.wait(doorbell, 0, seen, ms) !== 'timed-out'; } catch { return false; }   // a context that refuses Atomics.wait: the caller passes again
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
