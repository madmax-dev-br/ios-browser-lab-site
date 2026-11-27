// libdispatch at the symbol boundary, on the engine's green threads. Queues are objects of the lab (a guest allocation names each one); work items run on
// a pool of worker threads (non-main queues; a serial queue runs one item at a time, in order) or on the main thread inside dispatch_main (the main queue).
// Timers (dispatch_after, timer sources) use the process clocks. What the lab does not run fails by name; vouchers do not exist (voucher_copy is NULL).
// Swift jobs (dispatch_async_swift_job) run as libdispatch runs them: the job's metadata is a DispatchClassMetadata whose VTableInvoke (metadata + 48 with
// ObjC interop: Kind, Opaque, OpaqueObjC[3], VTableType, VTableInvoke) is called with (job, NULL, 0).
import { tolerate } from './tolerant.js';
import { APKError } from '../engine/apk-error.js';
import { BLOCKED } from '../engine/cpu.js';
import { n, s32, u32 } from './libc.js';
import { CPU_COUNT } from './mach.js';

const NOW = 0n, FOREVER = 0xffffffffffffffffn, MONO = 1n << 63n, WALL = 1n << 62n;

export function addDispatch(lib, data, ctx) {
  const queues = new Map();   // guest address -> { label, serial, main, items: [], busy, context, specific }
  const timers = [];          // { at (ms on p.now), queue, run }
  let workers = 0;
  const newQueue = (p, label, { serial = true, main = false, size = 128, at = 0, cls = main ? 'OS_dispatch_queue_main' : serial ? 'OS_dispatch_queue_serial' : 'OS_dispatch_queue_concurrent' } = {}) => { const a = at || p.malloc(size); if (!at) p.memory.fill(a, 0, size); ctx.osObject(p, a, cls);   // dispatch objects are Objective-C objects (libsystem/os-objects.js)
    queues.set(a, { addr: a, label, serial, main, items: [], busy: false, context: 0, specific: new Map() }); return a; };
  const queueOf = (p, q) => { const Q = queues.get(Number(q)); if (!Q) throw new APKError(`dispatch: 0x${Number(q).toString(16)} is not a dispatch queue the lab made (${p.describe(Number(q))})`, { kind: 'libsystem-dispatch' }); return Q; };
  data._dispatch_main_q = p => { const a = p.malloc(256); p.memory.fill(a, 0, 256); newQueue(p, 'com.apple.main-thread', { main: true, at: a }); ctx.mainQueue = a; return a; };
  data._dispatch_queue_attr_concurrent = p => { const a = p.malloc(64); p.memory.fill(a, 0, 64); ctx.concurrentAttr = a; return a; };
  const mainQueue = p => ctx.mainQueue ?? p.dyld.hle.get('/usr/lib/libSystem.B.dylib').lookup('__dispatch_main_q');
  const globals = new Map();
  lib.dispatch_get_global_queue = (p, c) => { const qos = Number(BigInt.asIntN(64, c.x[0])); if (!globals.has(qos)) globals.set(qos, newQueue(p, `com.apple.root.qos-${qos}`, { serial: false, cls: 'OS_dispatch_queue_global' })); return globals.get(qos); };
  lib.dispatch_queue_create = lib.dispatch_queue_create_with_target$V2 = (p, c) => newQueue(p, n(c, 0) ? p.readString(n(c, 0)) : '', { serial: !(n(c, 1) && n(c, 1) === ctx.concurrentAttr) });
  lib.dispatch_queue_attr_make_with_qos_class = lib.dispatch_queue_attr_make_initially_inactive = lib.dispatch_queue_attr_make_with_autorelease_frequency = (p, c) => c.x[0];
  lib.dispatch_queue_get_label = (p, c) => { const Q = c.x[0] ? queueOf(p, c.x[0]) : current(p); if (!Q) return 0; Q.labelPtr ??= p.allocString(Q.label); return Q.labelPtr; };
  const current = p => p.threads.current.dispatchQueue ?? (p.threads.current.main && p.threads.current.inMainQueue ? queues.get(mainQueue(p)) : null);
  ctx.currentQueueLabel = p => current(p)?.label ?? null;   // a fault report names the queue a dispatch block ran on (macho/provenance.js)
  lib.dispatch_get_current_queue = p => current(p)?.addr ?? lib.dispatch_get_global_queue(p, { x: [0n] });
  lib['dispatch_assert_queue$V2'] = lib.dispatch_assert_queue = (p, c) => { const want = queueOf(p, c.x[0]), cur = current(p); if (cur !== want && !(want.main && p.threads.current.main)) throw new APKError(`dispatch_assert_queue: BUG IN CLIENT OF LIBDISPATCH: Block was expected to execute on queue [${want.label}] (it runs on ${cur ? `[${cur.label}]` : 'no queue'}), from ${p.describe(Number(c.x[30]) - 4)}`, { kind: 'process-abort' }); };
  lib['dispatch_assert_queue_not$V2'] = lib.dispatch_assert_queue_not = (p, c) => { if (current(p) === queueOf(p, c.x[0])) throw new APKError('dispatch_assert_queue_not: BUG IN CLIENT OF LIBDISPATCH: Block was expected not to execute on this queue', { kind: 'process-abort' }); };
  lib.dispatch_set_context = (p, c) => { const Q = queues.get(n(c, 0)) ?? sources.get(n(c, 0)); if (!Q) throw new APKError('dispatch_set_context on an unknown object', { kind: 'libsystem-dispatch' }); Q.context = n(c, 1); };
  lib.dispatch_get_context = (p, c) => (queues.get(n(c, 0)) ?? sources.get(n(c, 0)))?.context ?? 0;
  lib.dispatch_queue_set_specific = (p, c) => { queueOf(p, c.x[0]).specific.set(n(c, 1), n(c, 2)); };
  lib.dispatch_queue_get_specific = (p, c) => queueOf(p, c.x[0]).specific.get(n(c, 1)) ?? 0;
  lib.dispatch_get_specific = (p, c) => current(p)?.specific.get(n(c, 0)) ?? 0;
  // reference counting: objects stay allocated (nothing the lab makes is freed by a release; recorded behavior, no effect on what code observes)
  lib.dispatch_retain = lib.os_retain = (p, c) => c.x[0];
  lib.dispatch_release = lib.os_release = (p, c) => { tolerate(p, 'dispatch lifetimes'); return c.x[0]; };   // never freed (libsystem/tolerant.js)
  lib.dispatch_activate = lib.dispatch_resume = (p, c) => { const s = sources.get(n(c, 0)); if (s) arm(p, s); };
  lib.dispatch_suspend = (p, c) => { if (!sources.has(n(c, 0))) throw new APKError('dispatch_suspend of a queue is not implemented', { kind: 'libsystem-dispatch' }); sources.get(n(c, 0)).suspended = true; };
  lib.voucher_copy = lib.voucher_copy_without_importance = () => 0;   // no vouchers exist in this process
  lib.voucher_adopt = () => 0;
  // ---- time (dispatch_time_t: 0 now, ~0 forever, uptime in mach ticks (24 MHz), bit 63 continuous, bits 63|62 wall clock in ns)
  const ticksNow = p => (BigInt(Math.floor(p.now() * 1e6)) * 3n) / 125n;
  lib.dispatch_time = (p, c) => { const when = c.x[0], delta = BigInt.asIntN(64, c.x[1]); if (when === FOREVER) return FOREVER; const d = (delta * 3n) / 125n;
    if ((when & (MONO | WALL)) === (MONO | WALL)) return (when + delta) | MONO | WALL; const base = when === NOW ? ticksNow(p) : when & ~MONO; return BigInt.asUintN(64, base + d) | (when & MONO); };
  lib.dispatch_walltime = (p, c) => { const ts = n(c, 0), ns = ts ? p.memory.read64(ts) * 1000000000n + p.memory.read64(ts + 8) : BigInt(Math.floor(p.wallMs() * 1e6)); return BigInt.asUintN(62, ns + BigInt.asIntN(64, c.x[1])) | MONO | WALL; };
  const deadlineMs = (p, when) => { if (when === FOREVER) return Infinity; if (when === NOW) return p.now(); if ((when & (MONO | WALL)) === (MONO | WALL)) return p.now() + (Number(when & ((1n << 62n) - 1n)) / 1e6 - p.wallMs()); return Number(((when & ~MONO) * 125n) / 3n) / 1e6; };
  // ---- running work
  const enqueue = (p, q, item) => { const Q = queueOf(p, q); Q.items.push(item); if (Q.port) ctx.machPorts.poke(Q.port); else if (!Q.main) ensureWorkers(p); p.threads.wake(); };
  const ready = Q => Q.items.length && !(Q.serial && Q.busy);
  // A work item is { fn, args, before?, after? } (before() false: skip it). Items run as TOP-LEVEL guest calls, never nested in JavaScript: the lab function that
  // starts one sets the argument registers and X30 to a continuation (a lab function of its own) and jumps to fn; the item returns into the continuation, which
  // finishes it and starts the next or returns to whoever called the draining function. A wait inside an item (a host event, a mutex, mach_msg) is therefore at the
  // top of the thread's own run and can return to the embedder (launchSliced) instead of holding the JavaScript stack. runNested is for the few callers that need
  // the item's effect before they return (dispatch_apply, once).
  const runNested = (p, Q, item, t) => {
    const prev = t.dispatchQueue; t.dispatchQueue = Q; Q.busy = true;
    try { if (!item.before || item.before() !== false) p.call(item.fn, item.args); } finally { Q.busy = false; t.dispatchQueue = prev; item.after?.(); p.threads.wake(); }
  };
  const startItem = (p, c, Q, item, t, continuation) => {
    (t.dq ??= []).push({ Q, item, prev: t.dispatchQueue }); t.dispatchQueue = Q; Q.busy = true;
    if (item.before && item.before() === false) { c.jumpTo = continuation; return; }   // skipped: straight to the continuation, which finishes it
    item.args.forEach((v, i) => { c.x[i] = BigInt.asUintN(64, BigInt(v)); });
    c.x[30] = BigInt(continuation); c.jumpTo = item.fn;
  };
  const finishItem = (p, t) => { const cur = t.dq.pop(); cur.Q.busy = false; t.dispatchQueue = cur.prev; cur.item.after?.(); p.threads.wake(); };
  const runItem = (p, Q, item, t) => runNested(p, Q, item, t);
  const dueTimers = p => { const now = p.now(); for (let i = 0; i < timers.length;) { if (timers[i].at <= now) { const t = timers.splice(i, 1)[0], Q = queueOf(p, t.queue); Q.items.push(t.item); if (Q.port) ctx.machPorts.poke(Q.port); else if (!Q.main) ensureWorkers(p); } else i++; } };
  const nextTimer = () => timers.reduce((m, t) => Math.min(m, t.at), Infinity);
  const pick = (p, main) => { dueTimers(p); for (const Q of queues.values()) if (Q.main === main && !Q.runloop && ready(Q)) return Q; return null; };
  const ensureWorkers = p => {
    if (workers >= CPU_COUNT) return;
    const busyWorkers = [...p.threads.threads.values()].filter(t => t.dispatchWorker && t.state !== 'done').length; if (busyWorkers >= CPU_COUNT) return;
    workers++;
    const entry = p.hostEntry('dispatch:worker', workerBody);
    const self = p.threads.create(entry, 0), rec = p.threads.byPthread(self); rec.dispatchWorker = true; rec.name = 'com.apple.root.default-qos (lab worker)'; p.memory.writePtr(rec.tp, self);
  };
  const workerBody = (p, c) => {   // a worker thread's whole life: run work while there is any, wait for more (suspended), never return
    const t = p.threads.current, Q = pick(p, false);
    if (!Q) { if (p.threads.wait(c, () => pick(p, false) !== null, { what: 'a dispatch worker waiting for work', wakeAt: nextTimer, external: true }) === BLOCKED) return BLOCKED; c.jumpTo = p.hostEntry('dispatch:worker', workerBody); return; }
    startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:worker-continue', workerContinue));
  };
  const workerContinue = (p, c) => { finishItem(p, p.threads.current); c.jumpTo = p.hostEntry('dispatch:worker', workerBody); };
  const mainLoop = (p, c) => {   // the main thread serves the main queue forever (dispatch_main never returns; exit() from a work item ends the process)
    const t = p.threads.current; if (!t.main) throw new APKError('dispatch_main called off the main thread', { kind: 'process-abort' });
    t.inMainQueue = true;
    const Q = pick(p, true);
    if (Q) { startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:main-continue', mainContinue)); return; }
    if (p.threads.wait(c, () => pick(p, true) !== null, { what: 'dispatch_main (the main queue has no work and nothing else can add any)', wakeAt: nextTimer, external: true }) === BLOCKED) return BLOCKED;   // launchSliced: back to the embedder; retried
    c.jumpTo = p.hostEntry('dispatch:main-loop', mainLoop);
  };
  const mainContinue = (p, c) => { finishItem(p, p.threads.current); c.jumpTo = p.hostEntry('dispatch:main-loop', mainLoop); };
  lib.dispatch_main = mainLoop;
  ctx.dispatchNextTimer = nextTimer;
  // ---- CoreFoundation's run loop integration (libdispatch's _4CF SPI): the main queue and run-loop queues announce work with a message on a port the run loop
  // waits on (mach_msg); the run loop then drains them. The port's queue limit is 1, as libdispatch's: one pending wake-up is enough.
  const portFor = (p, Q) => { if (!Q.port) { Q.port = ctx.machPorts.allocate(); const e = null; void e; ctx.machPorts.setQlimit?.(Q.port, 1); } if (Q.items.length) ctx.machPorts.poke(Q.port); return Q.port; };
  lib._dispatch_get_main_queue_port_4CF = p => portFor(p, queues.get(mainQueue(p)));
  lib._dispatch_main_queue_callback_4CF = (p, c) => {   // drains what the main queue holds now (items enqueued meanwhile wait for the next wake-up, which they poke)
    const Q = queues.get(mainQueue(p)), t = p.threads.current; dueTimers(p);
    if (!Q.items.length) return;
    (t.cf ??= []).push({ remaining: Q.items.length, savedLR: Number(c.x[30]), prevInMain: t.inMainQueue }); t.inMainQueue = true;
    startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:4cf-continue', cfContinue));
  };
  const cfContinue = (p, c) => {
    const t = p.threads.current, Q = queues.get(mainQueue(p)); finishItem(p, t);
    const st = t.cf[t.cf.length - 1];
    if (--st.remaining > 0 && Q.items.length) { startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:4cf-continue', cfContinue)); return; }
    t.cf.pop(); t.inMainQueue = st.prevInMain; if (Q.items.length && Q.port) ctx.machPorts.poke(Q.port);
    c.jumpTo = st.savedLR;   // back to the run loop that called the callback
  };
  lib._dispatch_runloop_root_queue_create_4CF = (p, c) => { const a = newQueue(p, n(c, 0) ? p.readString(n(c, 0)) : 'runloop-queue'); const Q = queues.get(a); Q.runloop = true; portFor(p, Q); return a; };
  lib._dispatch_runloop_root_queue_get_port_4CF = (p, c) => portFor(p, queueOf(p, c.x[0]));
  lib._dispatch_runloop_root_queue_wakeup_4CF = (p, c) => { ctx.machPorts.poke(portFor(p, queueOf(p, c.x[0]))); };
  lib._dispatch_runloop_root_queue_perform_4CF = (p, c) => {
    const Q = queueOf(p, c.x[0]), t = p.threads.current; dueTimers(p); if (!Q.items.length) return 0;
    (t.performs ??= []).push({ Q, savedLR: Number(c.x[30]) }); startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:perform-continue', performContinue));
  };
  const performContinue = (p, c) => { const t = p.threads.current; finishItem(p, t); const st = t.performs.pop(); c.x[0] = st.Q.items.length ? 1n : 0n; c.jumpTo = st.savedLR; };
  const callFn = (p, fn, arg) => ({ fn, args: [arg] });
  const blockCopy = (p, b) => Number(p.call(p.dyld.lookupIn({ hle: p.dyld.hle.get('/usr/lib/libSystem.B.dylib') }, '__Block_copy'), [b]));
  const blockRun = (p, b) => { const copy = blockCopy(p, b), release = p.dyld.lookupIn({ hle: p.dyld.hle.get('/usr/lib/libSystem.B.dylib') }, '__Block_release'); return { fn: p.memory.readPtr(copy + 16), args: [copy], after: () => p.call(release, [copy]) }; };
  lib.dispatch_async_f = (p, c) => enqueue(p, c.x[0], callFn(p, n(c, 2), n(c, 1)));
  lib.dispatch_async = (p, c) => enqueue(p, c.x[0], blockRun(p, n(c, 1)));
  lib.dispatch_async_swift_job = (p, c) => { const job = n(c, 1), meta = p.memory.readPtr(job); enqueue(p, c.x[0], { fn: p.memory.readPtr(meta + 48), args: [job, 0, 0] }); };
  lib.dispatch_after_f = (p, c) => { timers.push({ at: deadlineMs(p, c.x[0]), queue: n(c, 1), item: callFn(p, n(c, 3), n(c, 2)) }); p.threads.wake(); ensureWorkers(p); };
  lib.dispatch_after = (p, c) => { timers.push({ at: deadlineMs(p, c.x[0]), queue: n(c, 1), item: blockRun(p, n(c, 2)) }); p.threads.wake(); ensureWorkers(p); };
  const sync = (p, c, q, item) => {   // runs on the calling thread once the (serial) queue is free, as libdispatch's sync does
    const Q = queueOf(p, q), t = p.threads.current;
    if (Q.serial && current(p) === Q) throw new APKError(`dispatch_sync onto the queue it runs on [${Q.label}]: deadlock (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' });
    const got = p.threads.wait(c, () => !(Q.serial && (Q.busy || Q.items.length)), { what: () => `dispatch_sync onto [${Q.label}]` }); if (got === BLOCKED) return BLOCKED;
    (t.syncs ??= []).push(Number(c.x[30])); startItem(p, c, Q, item(), t, p.hostEntry('dispatch:sync-continue', syncContinue));
  };
  const syncContinue = (p, c) => { const t = p.threads.current; finishItem(p, t); c.jumpTo = t.syncs.pop(); };
  lib.dispatch_sync_f = (p, c) => { const fn = n(c, 2), arg = n(c, 1); return sync(p, c, c.x[0], () => callFn(p, fn, arg)); };
  // ---- dispatch blocks (dispatch_block_create ...: DispatchWorkItem): a block object of the lab whose invoke runs the caller's block (unless it was
  // cancelled first), then marks it done the first time, wakes dispatch_block_wait and submits the dispatch_block_notify blocks. It is a global block (Block_copy and
  // Block_release keep it as it is): it lives as long as the process, as the lab's dispatch objects do (TOLERANT-ANSWERS.md, dispatch lifetimes).
  const dblocks = new Map();   // wrapper -> { inner, done, started, canceled, notify: [[queue, block]] }
  const BLOCK_IS_GLOBAL = 1 << 28;
  const dblockInvoke = (p, c) => {
    const b = dblocks.get(n(c, 0)); if (!b) throw new APKError(`dispatch block invoke of an unknown block 0x${n(c, 0).toString(16)} (known ${[...dblocks.keys()].map(k => k.toString(16)).join(' ')})`, { kind: 'libsystem-dispatch' });
    if (!b.canceled) p.call(p.memory.readPtr(b.inner + 16), [b.inner]);   // each invocation runs it (perform twice runs twice); wait and notify see the first
    const first = !b.done; b.done = true; if (!first) return; p.threads.wake();
    for (const [q, nb] of b.notify.splice(0)) enqueue(p, q, blockRun(p, nb));
  };
  const dblockCreate = (p, inner) => {
    const mem = p.memory, w = p.malloc(40), desc = p.malloc(16); mem.fill(w, 0, 40); mem.fill(desc, 0, 16); mem.write64(desc + 8, 40n);
    mem.writePtr(w, p.dyld.lookupIn({ hle: p.dyld.hle.get('/usr/lib/libSystem.B.dylib') }, '__NSConcreteGlobalBlock')); mem.writeU32(w + 8, BLOCK_IS_GLOBAL);   // the class libSystem exports (libsystem_blocks' when the image has it)
    mem.writePtr(w + 16, p.hostEntry('dispatch_block.invoke', dblockInvoke)); mem.writePtr(w + 24, desc); mem.writePtr(w + 32, inner);
    dblocks.set(w, { inner: blockCopy(p, inner), done: false, canceled: false, notify: [] }); return w;
  };
  const dblock = (p, b) => { const r = dblocks.get(b); if (!r) throw new APKError(`dispatch block function on 0x${b.toString(16)}, which dispatch_block_create did not make (an undefined behavior on a device)`, { kind: 'libsystem-dispatch' }); return r; };
  lib.dispatch_block_create = (p, c) => dblockCreate(p, n(c, 1));   // (flags, block): the flags only change QoS and voucher propagation, which the lab does not have
  lib.dispatch_block_create_with_qos_class = (p, c) => dblockCreate(p, n(c, 3));   // (flags, qos, relative priority, block)
  lib.dispatch_block_perform = (p, c) => { const b = n(c, 1); p.call(p.memory.readPtr(b + 16), [b]); };
  lib.dispatch_block_cancel = (p, c) => { dblock(p, n(c, 0)).canceled = true; };
  lib.dispatch_block_testcancel = (p, c) => dblock(p, n(c, 0)).canceled ? 1 : 0;
  lib.dispatch_block_notify = (p, c) => { const b = dblock(p, n(c, 0)); if (b.done) enqueue(p, c.x[1], blockRun(p, n(c, 2))); else b.notify.push([c.x[1], n(c, 2)]); };
  // dispatch_block_wait(block, timeout): 0 once it has run (or was cancelled and its turn came), non-zero at the deadline
  lib.dispatch_block_wait = (p, c) => {
    const b = dblock(p, n(c, 0)), t = p.threads.current, dl = t.blockDeadline ??= deadlineMs(p, c.x[1]);
    const got = p.threads.wait(c, () => b.done || p.now() >= dl, { what: () => `dispatch_block_wait at ${p.describe(n(c, 0))}`, deadline: dl, wakeAt: nextTimer, external: true });
    if (got === BLOCKED) return BLOCKED; t.blockDeadline = undefined; return b.done ? 0 : 1;
  };
  lib.dispatch_async_and_wait = (p, c) => lib.dispatch_sync(p, c);   // runs the block on the queue's behalf and returns when it has run, as dispatch_sync does here
  lib.dispatch_sync = (p, c) => { const b = n(c, 1); return sync(p, c, c.x[0], () => ({ fn: p.memory.readPtr(b + 16), args: [b] })); };
  // ---- sources: timers only
  const sources = new Map();
  data._dispatch_source_type_timer = p => { const a = p.malloc(32); p.memory.fill(a, 0, 32); ctx.timerType = a; return a; };
  lib.dispatch_source_create = (p, c) => { if (n(c, 0) !== ctx.timerType) throw new APKError(`dispatch_source_create of type ${p.describe(n(c, 0))}: only DISPATCH_SOURCE_TYPE_TIMER is implemented`, { kind: 'libsystem-dispatch' }); const a = p.malloc(64); p.memory.fill(a, 0, 64); ctx.osObject(p, a, 'OS_dispatch_source'); sources.set(a, { addr: a, queue: n(c, 3), context: 0, start: FOREVER, interval: FOREVER, handler: null, cancelled: false }); return a; };
  lib.dispatch_source_set_timer = (p, c) => { const s = sources.get(n(c, 0)); s.start = c.x[1]; s.interval = c.x[2]; if (s.armed) arm(p, s); };
  lib.dispatch_source_set_event_handler_f = (p, c) => { const s = sources.get(n(c, 0)), fn = n(c, 1); s.handler = () => ({ fn, args: [s.context] }); };
  lib.dispatch_source_set_event_handler = (p, c) => { const s = sources.get(n(c, 0)), b = blockCopy(p, n(c, 1)); s.handler = () => ({ fn: p.memory.readPtr(b + 16), args: [b] }); };
  lib.dispatch_source_cancel = (p, c) => { const s = sources.get(n(c, 0)); if (s.cancelled) return; s.cancelled = true; for (let i = timers.length - 1; i >= 0; i--) if (timers[i].source === s) timers.splice(i, 1); if (s.cancelHandler) enqueue(p, s.queue, s.cancelHandler()); };
  lib.dispatch_source_set_cancel_handler_f = (p, c) => { const s = sources.get(n(c, 0)), fn = n(c, 1); s.cancelHandler = () => ({ fn, args: [s.context] }); };
  lib.dispatch_source_set_cancel_handler = (p, c) => { const s = sources.get(n(c, 0)), b = blockCopy(p, n(c, 1)); s.cancelHandler = () => ({ fn: p.memory.readPtr(b + 16), args: [b] }); };
  lib.dispatch_source_testcancel = (p, c) => sources.get(n(c, 0))?.cancelled ? 1 : 0;
  const arm = (p, s) => {
    s.armed = true; for (let i = timers.length - 1; i >= 0; i--) if (timers[i].source === s) timers.splice(i, 1);
    if (s.start === FOREVER || s.cancelled) return;
    const fire = at => timers.push({ at, queue: s.queue, source: s, get item() { const h = s.handler?.() ?? { fn: 0, args: [] }; return { ...h, before: () => { if (s.cancelled || s.suspended || !h.fn) return false; if (s.interval !== FOREVER) fire(p.now() + Number(s.interval) / 1e6); return true; } }; } });
    fire(deadlineMs(p, s.start)); ensureWorkers(p); p.threads.wake();
  };
  // ---- semaphores and groups (state in the lab; the guest object is a handle)
  const sems = new Map();
  lib.dispatch_semaphore_create = (p, c) => { const a = p.malloc(32); p.memory.fill(a, 0, 32); ctx.osObject(p, a, 'OS_dispatch_semaphore'); sems.set(a, { value: Number(BigInt.asIntN(64, c.x[0])) }); return a; };
  lib.dispatch_semaphore_signal = (p, c) => { const s = sems.get(n(c, 0)); s.value++; p.threads.wake(); return 0; };
  lib.dispatch_semaphore_wait = (p, c) => { const s = sems.get(n(c, 0)), t = p.threads.current, dl = t.semDeadline ??= deadlineMs(p, c.x[1]); const got = p.threads.wait(c, () => s.value > 0 || p.now() >= dl, { what: () => `dispatch_semaphore_wait at ${p.describe(n(c, 0))}`, deadline: dl, wakeAt: nextTimer, external: true }); if (got === BLOCKED) return BLOCKED; t.semDeadline = undefined; if (s.value > 0) { s.value--; return 0; } return 1; };
  const groups = new Map();
  lib.dispatch_group_create = p => { const a = p.malloc(32); p.memory.fill(a, 0, 32); ctx.osObject(p, a, 'OS_dispatch_group'); groups.set(a, { count: 0, notify: [] }); return a; };
  const leave = (p, g) => { g.count--; if (!g.count) { for (const nfy of g.notify.splice(0)) enqueue(p, nfy.queue, nfy.item); p.threads.wake(); } };
  lib.dispatch_group_enter = (p, c) => { groups.get(n(c, 0)).count++; };
  lib.dispatch_group_leave = (p, c) => leave(p, groups.get(n(c, 0)));
  lib.dispatch_group_async_f = (p, c) => { const g = groups.get(n(c, 0)), item = callFn(p, n(c, 3), n(c, 2)); g.count++; enqueue(p, c.x[1], { ...item, after: () => leave(p, g) }); };
  lib.dispatch_group_async = (p, c) => { const g = groups.get(n(c, 0)), item = blockRun(p, n(c, 2)); g.count++; enqueue(p, c.x[1], { ...item, after: () => { item.after(); leave(p, g); } }); };
  lib.dispatch_group_notify_f = (p, c) => { const g = groups.get(n(c, 0)), nfy = { queue: n(c, 1), item: callFn(p, n(c, 3), n(c, 2)) }; if (!g.count) enqueue(p, nfy.queue, nfy.item); else g.notify.push(nfy); };
  lib.dispatch_group_notify = (p, c) => { const g = groups.get(n(c, 0)), nfy = { queue: n(c, 1), item: blockRun(p, n(c, 2)) }; if (!g.count) enqueue(p, nfy.queue, nfy.item); else g.notify.push(nfy); };
  lib.dispatch_group_wait = (p, c) => { const g = groups.get(n(c, 0)), dl = deadlineMs(p, c.x[1]); const got = p.threads.wait(c, () => g.count === 0 || p.now() >= dl, { what: 'dispatch_group_wait', deadline: dl, wakeAt: nextTimer, external: true }); if (got === BLOCKED) return BLOCKED; return g.count === 0 ? 0 : 1; };
  lib.dispatch_apply_f = (p, c) => { const count = n(c, 0), fn = n(c, 3), arg = n(c, 2); for (let i = 0; i < count; i++) p.call(fn, [arg, i]); };   // the iterations run in order on the caller (a valid schedule of a concurrent apply)
}
