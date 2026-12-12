// libdispatch at the symbol boundary, on the engine's green threads. Queues are objects of the lab (a guest allocation names each one); work items run on
// a pool of worker threads (non-main queues; a serial queue runs one item at a time, in order) or on the main thread inside dispatch_main (the main queue).
// Timers (dispatch_after, timer sources) use the process clocks. What the lab does not run fails by name; vouchers do not exist (voucher_copy is NULL).
// Swift jobs (dispatch_async_swift_job) run as libdispatch runs them: the job's metadata is a DispatchClassMetadata whose VTableInvoke (metadata + 48 with
// ObjC interop: Kind, Opaque, OpaqueObjC[3], VTableType, VTableInvoke) is called with (job, NULL, 0).
import { tolerate } from './tolerant.js?b=b559913a3d72c9738b69d1ff83cff63691205040';
import { APKError } from '../engine/apk-error.js?b=b559913a3d72c9738b69d1ff83cff63691205040';
import { BLOCKED } from '../engine/cpu.js?b=b559913a3d72c9738b69d1ff83cff63691205040';
import { n, s32, u32 } from './libc.js?b=b559913a3d72c9738b69d1ff83cff63691205040';

const NOW = 0n, FOREVER = 0xffffffffffffffffn, MONO = 1n << 63n, WALL = 1n << 62n;

const KERN_OPERATION_TIMED_OUT = 49;   // what libdispatch's waits answer on a timeout (_DSEMA4_TIMEOUT), measured on macOS
export function addDispatch(lib, data, ctx) {
  const before = new Set(Object.keys(lib));   // the functions this module adds are wrapped at the end (`entry`: which one runs, for the stop messages)
  const queues = new Map();   // guest address -> { label, serial, main, items: [], busy, context, specific }
  const timers = [];          // { at (ms on p.now), queue, run }
  let workers = 0;
  // a queue: serial (one item at a time, in order) or concurrent (items run on several workers; a barrier item waits for the running ones and holds back the
  // later ones); `running` counts its items executing now. qos/rel are what dispatch_queue_get_qos_class reports; inactive and suspended hold its items back.
  const newQueue = (p, label, { serial = true, main = false, size = 128, at = 0, qos = 0, rel = 0, inactive = false, global = false, workloop = false, target = null, ownQos = false, cls = main ? 'OS_dispatch_queue_main' : workloop ? 'OS_dispatch_workloop' : global ? 'OS_dispatch_queue_global' : serial ? 'OS_dispatch_queue_serial' : 'OS_dispatch_queue_concurrent' } = {}) => { const a = at || p.malloc(size); if (!at) p.memory.fill(a, 0, size); ctx.osObject(p, a, cls);   // dispatch objects are Objective-C objects (libsystem/os-objects.js)
    queues.set(a, { addr: a, label, serial, main, global, workloop, items: [], busy: false, running: 0, barrierActive: false, inactive, suspended: 0, qos, rel, ownQos, target, inner: 0, context: 0, specific: new Map() }); return a; };
  // the target hierarchy (dispatch_set_target_queue, dispatch_queue_create_with_target): a queue's items run under each queue up its chain. A serial queue in
  // the chain lets one item of its whole subtree run at a time (`inner` counts its subqueues' items running); a suspended, inactive or barrier-holding one
  // holds the subtree back; a chain that ends at the main queue runs on the main thread. A global target is the root (null), as libdispatch's default.
  const ancestors = Q => { const out = []; for (let T = Q.target; T; T = T.target) out.push(T); return out; };
  const mainBound = Q => { for (let T = Q; T; T = T.target) if (T.main) return true; return false; };
  const chainHeld = Q => { for (let T = Q.target; T; T = T.target) { if (T.inactive || T.suspended || T.barrierActive) return true; if (T.serial && !T.global && (T.running > 0 || T.inner > 0)) return true; } return false; };
  // the libdispatch function running now and its caller (set by the wrapper at the end of this module), so a bad argument's stop names both
  let entry = null;
  const callSite = (p, e = entry) => e ? `${e.name} called at ${p.describe(e.caller)}` : 'a libdispatch function';
  // Retain queue and tolerant NULL returns on the calling thread even when other threads make many host calls.
  const zeroHint = p => {
    const history = p.threads.current.dispatchZeroReturns ?? [];
    const candidates = history.slice(-4).reverse().map(r => {
      const name = r.tolerant ? `${r.tolerant.name} (missing, tolerant answer)` : p.hostNames[r.index];
      const args = r.priority === undefined ? '' : ` [priority ${r.priority}, flags ${r.flags}]`;
      return `${name} from ${p.describe(r.caller)} (${p.hostSeq - r.seq} lab calls ago)${args}`;
    });
    return candidates.length ? `; answered NULL on this thread shortly before: ${candidates.join('; ')}` : '';
  };
  const queueOf = (p, q, e = entry) => {
    const a = Number(q), Q = queues.get(a); if (Q) return Q;
    const details = {
      kind: 'libsystem-dispatch', function: e?.name ?? null,
      caller: e ? p.describe(e.caller) : null, threadId: p.threads.current.tid,
    };
    if (!a) throw new APKError(`${callSite(p, e)} with a NULL queue: libdispatch dereferences it (EXC_BAD_ACCESS on a device)${zeroHint(p)}`, { ...details, nullQueue: true });
    throw new APKError(`${callSite(p, e)} with 0x${a.toString(16)}, which is not a dispatch queue the lab made (${p.describe(a)})`, details);
  };
  data._dispatch_main_q = p => { const a = p.malloc(256); p.memory.fill(a, 0, 256); newQueue(p, 'com.apple.main-thread', { main: true, at: a }); ctx.mainQueue = a; return a; };
  data._dispatch_queue_attr_concurrent = p => { const a = p.malloc(64); p.memory.fill(a, 0, 64); ctx.osObject(p, a, 'OS_dispatch_queue_attr'); ctx.concurrentAttr = a; return a; };   // queue attributes are immortal OS objects of class OS_dispatch_queue_attr, as libdispatch's (measured on macOS)
  const mainQueue = p => ctx.mainQueue ?? p.dyld.hle.get('/usr/lib/libSystem.B.dylib').lookup('__dispatch_main_q');
  // the global (root) queues, one per QoS class; the old priorities name the same queues. The default one reports QOS_CLASS_UNSPECIFIED, as libdispatch's does.
  // Each class has three root queues: the plain one, the overcommit one (DISPATCH_QUEUE_OVERCOMMIT 0x2: a thread whenever it has work, the default target of
  // serial queues and sources) and the cooperative one (DISPATCH_QUEUE_COOPERATIVE 0x4, Swift concurrency's); any other flag, both together, or an unknown
  // priority answer NULL, as libdispatch's DISPATCH_BAD_INPUT (measured on macOS: tests/src/dispatch-null.c)
  const ROOTS = { 0x21: 'user-interactive', 0x19: 'user-initiated', 0x15: 'default', 0x11: 'utility', 0x09: 'background', 0x05: 'maintenance' }, PRIORITIES = { 2: 0x19, 0: 0x15, [-2]: 0x11, [-32768]: 0x09 };
  const OVERCOMMIT = 2, COOPERATIVE = 4;
  const globals = new Map();
  const globalQueue = (p, id, flags = 0) => { const qos = Object.prototype.hasOwnProperty.call(ROOTS, id) ? id : PRIORITIES[id]; if (qos === undefined) return 0;
    if ((flags & ~(OVERCOMMIT | COOPERATIVE)) || flags === (OVERCOMMIT | COOPERATIVE)) return 0;
    const key = `${qos}/${flags}`, suffix = flags === OVERCOMMIT ? '.overcommit' : flags === COOPERATIVE ? '.cooperative' : '';
    if (!globals.has(key)) { const a = newQueue(p, `com.apple.root.${ROOTS[qos]}-qos${suffix}`, { serial: false, global: true, qos: qos === 0x15 ? 0 : qos }); queues.get(a).overcommitRoot = flags === OVERCOMMIT; globals.set(key, a); }
    return globals.get(key); };
  const defaultTarget = p => globalQueue(p, 0, OVERCOMMIT);   // what a source made with a NULL queue, or retargeted to NULL, runs on (_dispatch_get_default_queue(true))
  lib.dispatch_get_global_queue = (p, c) => { const flags = c.x[1]; return flags > 0xffn ? 0 : globalQueue(p, Number(BigInt.asIntN(64, c.x[0])), Number(flags)); };
  // queue attributes: NULL (serial), DISPATCH_QUEUE_CONCURRENT and the derived ones (QoS class, initially inactive, autorelease frequency), interned as libdispatch's are
  const attrs = new Map(), attrKeys = new Map();
  const attrOf = (p, a) => { if (!a) return { concurrent: false, qos: 0, rel: 0, inactive: false, freq: 0 }; if (a === ctx.concurrentAttr) return { concurrent: true, qos: 0, rel: 0, inactive: false, freq: 0 };
    const r = attrs.get(a); if (!r) throw new APKError(`dispatch: 0x${a.toString(16)} is not a queue attribute (${p.describe(a)})`, { kind: 'libsystem-dispatch' }); return r; };
  const internAttr = (p, info) => { const key = `${info.concurrent}/${info.qos}/${info.rel}/${info.inactive}/${info.freq}`; if (key === 'false/0/0/false/0') return 0; if (key === 'true/0/0/false/0' && ctx.concurrentAttr) return ctx.concurrentAttr;
    if (!attrKeys.has(key)) { const a = p.malloc(64); p.memory.fill(a, 0, 64); ctx.osObject(p, a, 'OS_dispatch_queue_attr'); attrs.set(a, info); attrKeys.set(key, a); } return attrKeys.get(key); };
  const QOS_CLASSES = new Set([0, 0x21, 0x19, 0x15, 0x11, 0x09, 0x05]);   // QOS_CLASS_MAINTENANCE included, as libdispatch's _dispatch_qos_class_valid
  lib.dispatch_queue_attr_make_with_qos_class = (p, c) => { const qos = u32(c, 1), rel = s32(c, 2); if (!QOS_CLASSES.has(qos) || rel > 0 || rel < -15) return 0; return internAttr(p, { ...attrOf(p, n(c, 0)), qos, rel }); };
  lib.dispatch_queue_attr_make_initially_inactive = (p, c) => internAttr(p, { ...attrOf(p, n(c, 0)), inactive: true });
  lib.dispatch_queue_attr_make_with_autorelease_frequency = (p, c) => internAttr(p, { ...attrOf(p, n(c, 0)), freq: u32(c, 1) });
  const createQueue = (p, labelPtr, attr, target = 0) => { const info = attrOf(p, attr), T = target ? queueOf(p, target) : null;
    return newQueue(p, labelPtr ? p.readString(labelPtr) : '', { serial: !info.concurrent, qos: info.qos || (T?.global ? T.qos : 0), rel: info.qos ? info.rel : T?.global ? T.rel : 0, ownQos: !!info.qos, inactive: info.inactive, target: T && !T.global ? T : null }); };   // dispatch_queue_get_qos_class: the queue's own attribute, else a global target's class; a custom target's is not reported (measured on macOS: tests/src/dispatch-more.c, launch-sink.mm)
  lib.dispatch_queue_create = (p, c) => createQueue(p, n(c, 0), n(c, 1));
  lib['dispatch_queue_create_with_target$V2'] = lib.dispatch_queue_create_with_target = (p, c) => createQueue(p, n(c, 0), n(c, 1), n(c, 2));
  // dispatch_set_target_queue(object, queue): a queue's or a source's target (NULL: the default root queue). Retargeted onto a global queue, a queue without a
  // QoS attribute of its own reports that queue's class (measured on macOS: tests/src/dispatch-targets.c); onto a custom queue, none.
  lib.dispatch_set_target_queue = (p, c) => {
    const obj = n(c, 0), tq = n(c, 1), s = sources.get(obj);
    if (s) { if (tq) queueOf(p, tq); s.queue = tq || defaultTarget(p); return; }
    if (!queues.has(obj)) throw new APKError(`dispatch_set_target_queue of ${obj ? p.describe(obj) : 'NULL'}, which is not a queue or a source the lab made (the lab has no target for other dispatch objects), called at ${p.describe(entry.caller)}`, { kind: 'libsystem-dispatch' });
    const Q = queueOf(p, obj);
    if (Q.main || Q.global) return;   // a root queue or the main queue keeps its target: libdispatch returns without a change (global objects; measured on macOS)
    const T = tq ? queueOf(p, tq) : null;
    if (T?.runloop) throw new APKError(`dispatch_set_target_queue of [${Q.label}] onto a run loop queue [${T.label}]: the lab does not drain subqueues through a run loop queue`, { kind: 'libsystem-dispatch' });
    for (let X = T; X; X = X.target) if (X === Q) throw new APKError(`dispatch_set_target_queue of [${Q.label}] onto [${T.label}]: a cycle in the target hierarchy (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' });
    Q.target = T && !T.global ? T : null;
    if (!Q.ownQos) { Q.qos = T?.global ? T.qos : 0; Q.rel = T?.global ? T.rel : 0; }
    if (Q.items.length) announce(p, Q); p.threads.wake();
  };
  lib.dispatch_queue_get_qos_class = (p, c) => { const Q = queueOf(p, c.x[0]); if (n(c, 1)) p.memory.writeU32(n(c, 1), Q.main ? 0 : Q.rel); return Q.main ? 0x21 : Q.qos; };
  // workloops: serial queues of their own class; their attributes are set while inactive, and work submitted before activation is a client bug, as on a device
  lib.dispatch_workloop_create = (p, c) => newQueue(p, n(c, 0) ? p.readString(n(c, 0)) : '', { workloop: true });
  lib.dispatch_workloop_create_inactive = (p, c) => newQueue(p, n(c, 0) ? p.readString(n(c, 0)) : '', { workloop: true, inactive: true });
  const workloopAttr = what => (p, c) => { const Q = queueOf(p, c.x[0]); if (!Q.workloop) throw new APKError(`${what} on [${Q.label}], which is not a workloop (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' });
    if (!Q.inactive) throw new APKError(`${what} on the workloop [${Q.label}] after it was activated (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' }); Q[what] = c.x[1]; };
  lib.dispatch_workloop_set_autorelease_frequency = workloopAttr('dispatch_workloop_set_autorelease_frequency');
  lib.dispatch_workloop_set_os_workgroup = workloopAttr('dispatch_workloop_set_os_workgroup');
  // never NULL (the header: a queue made without a label answers ""). The NULL argument (DISPATCH_CURRENT_QUEUE_LABEL) is the current queue's label; outside any queue
  // the main thread answers the main queue's and any other thread the default overcommit root queue's, as libdispatch (measured on macOS: tests/src/queue-labels.c).
  lib.dispatch_queue_get_label = (p, c) => {
    const Q = queueOf(p, c.x[0] || currentOrDefault(p));
    Q.labelPtr ??= p.allocString(Q.label);
    return Q.labelPtr;
  };
  const current = p => p.threads.current.dispatchQueue ?? (p.threads.current.main && p.threads.current.inMainQueue ? queues.get(mainQueue(p)) : null);
  const currentOrDefault = p => current(p)?.addr ?? (p.threads.current.main ? mainQueue(p) : defaultTarget(p));
  ctx.currentQueueLabel = p => current(p)?.label ?? null;   // a fault report names the queue a dispatch block ran on (macho/provenance.js)
  lib.dispatch_get_current_queue = currentOrDefault;
  const onQueue = (p, want) => { const cur = current(p); return (!!cur && (cur === want || ancestors(cur).includes(want))) || (want.main && p.threads.current.main); };   // the current item runs on `want` or on a queue under it
  lib['dispatch_assert_queue$V2'] = lib.dispatch_assert_queue = (p, c) => { const want = queueOf(p, c.x[0]), cur = current(p); if (!onQueue(p, want)) throw new APKError(`dispatch_assert_queue: BUG IN CLIENT OF LIBDISPATCH: Block was expected to execute on queue [${want.label}] (it runs on ${cur ? `[${cur.label}]` : 'no queue'}), from ${p.describe(Number(c.x[30]) - 4)}`, { kind: 'process-abort' }); };
  lib['dispatch_assert_queue_not$V2'] = lib.dispatch_assert_queue_not = (p, c) => { const want = queueOf(p, c.x[0]), cur = current(p); if (cur && (cur === want || ancestors(cur).includes(want))) throw new APKError('dispatch_assert_queue_not: BUG IN CLIENT OF LIBDISPATCH: Block was expected not to execute on this queue', { kind: 'process-abort' }); };
  // every dispatch object has a context (queues, sources, groups, semaphores, data, I/O channels: measured on macOS); NULL or another address is a crash on a device
  const contextOf = (p, a) => { const Q = queues.get(a) ?? sources.get(a) ?? (groups.has(a) || sems.has(a) || datas.has(a) || channels.has(a) ? (otherContexts.get(a) ?? otherContexts.set(a, { context: 0 }).get(a)) : null);
    if (!Q) throw new APKError(`${callSite(p)} on ${a ? `0x${a.toString(16)}, which is not a dispatch object the lab made (${p.describe(a)})` : 'NULL: libdispatch dereferences it (EXC_BAD_ACCESS on a device)'}${a ? '' : zeroHint(p)}`, { kind: 'libsystem-dispatch', function: entry?.name ?? null }); return Q; };
  const otherContexts = new Map();
  lib.dispatch_set_context = (p, c) => { contextOf(p, n(c, 0)).context = n(c, 1); };
  lib.dispatch_get_context = (p, c) => contextOf(p, n(c, 0)).context;
  lib.dispatch_queue_set_specific = (p, c) => { queueOf(p, c.x[0]).specific.set(n(c, 1), n(c, 2)); };
  lib.dispatch_queue_get_specific = (p, c) => queueOf(p, c.x[0]).specific.get(n(c, 1)) ?? 0;
  lib.dispatch_get_specific = (p, c) => { const k = n(c, 0); for (let Q = current(p); Q; Q = Q.target) if (Q.specific.has(k)) return Q.specific.get(k); return 0; };   // the current queue, then up its target hierarchy
  // reference counting: objects stay allocated (nothing the lab makes is freed by a release; recorded behavior, no effect on what code observes)
  lib.dispatch_retain = lib.os_retain = (p, c) => c.x[0];
  lib.dispatch_release = lib.os_release = (p, c) => { tolerate(p, 'dispatch lifetimes'); return c.x[0]; };   // never freed (libsystem/tolerant.js)
  // activation and suspension (queues, workloops, sources): dispatch_resume of an inactive object activates it; a resume without a suspension is a client bug
  const activateQueue = (p, Q) => { if (!Q.inactive) return; Q.inactive = false; if (Q.items.length) announce(p, Q); for (const R of queues.values()) if (R !== Q && R.items.length && R.target && ancestors(R).includes(Q)) announce(p, R); p.threads.wake(); };   // its subqueues' work may go on too
  lib.dispatch_activate = (p, c) => { const s = sources.get(n(c, 0)); if (s) return activateSource(p, s); activateQueue(p, queueOf(p, c.x[0])); };
  lib.dispatch_resume = (p, c) => { const s = sources.get(n(c, 0));
    if (s) { if (!s.active) return activateSource(p, s); if (!s.suspended) throw new APKError('dispatch_resume of a source that is not suspended: over-resume (BUG IN CLIENT OF LIBDISPATCH)', { kind: 'process-abort' }); if (--s.suspended === 0) resumeSource(p, s); return; }
    const Q = queueOf(p, c.x[0]); if (Q.inactive) return activateQueue(p, Q);
    if (!Q.suspended) throw new APKError(`dispatch_resume of [${Q.label}], which is not suspended: over-resume (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' });
    if (--Q.suspended === 0) { Q.inactive = true; activateQueue(p, Q); } };
  lib.dispatch_suspend = (p, c) => { const s = sources.get(n(c, 0)); if (s) { s.suspended++; return; } queueOf(p, c.x[0]).suspended++; };
  lib.voucher_copy = lib.voucher_copy_without_importance = () => 0;   // no vouchers exist in this process
  lib.voucher_adopt = () => 0;
  // ---- time (dispatch_time_t: 0 now, ~0 forever, uptime in mach ticks (24 MHz), bit 63 continuous, bits 63|62 wall clock in ns)
  const ticksNow = p => (BigInt(Math.floor(p.readClock() * 1e6)) * 3n) / 125n;   // dispatch_time(DISPATCH_TIME_NOW, ...): a guest clock read
  lib.dispatch_time = (p, c) => { const when = c.x[0], delta = BigInt.asIntN(64, c.x[1]); if (when === FOREVER) return FOREVER; const d = (delta * 3n) / 125n;
    if ((when & (MONO | WALL)) === (MONO | WALL)) return (when + delta) | MONO | WALL; const base = when === NOW ? ticksNow(p) : when & ~MONO; return BigInt.asUintN(64, base + d) | (when & MONO); };
  lib.dispatch_walltime = (p, c) => { const ts = n(c, 0), ns = ts ? p.memory.read64(ts) * 1000000000n + p.memory.read64(ts + 8) : BigInt(Math.floor(p.readWall() * 1e6)); return BigInt.asUintN(62, ns + BigInt.asIntN(64, c.x[1])) | MONO | WALL; };
  const deadlineMs = (p, when) => { if (when === FOREVER) return Infinity; if (when === NOW) return p.now(); if ((when & (MONO | WALL)) === (MONO | WALL)) return p.now() + (Number(when & ((1n << 62n) - 1n)) / 1e6 - p.wallMs()); return Number(((when & ~MONO) * 125n) / 3n) / 1e6; };
  // ---- running work
  const enqueue = (p, q, item) => enqueueOn(p, queueOf(p, q), item);
  const enqueueOn = (p, Q, item) => {
    if (Q.workloop && Q.inactive) throw new APKError(`work submitted to the workloop [${Q.label}] before dispatch_activate (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' });
    if (item.barrier && (Q.serial || Q.global)) item = { ...item, barrier: false };   // a barrier on a serial queue is plain work; on a global queue it is plain async (libdispatch's documented behavior)
    Q.items.push(item); if (Q.inactive || Q.suspended) return; announce(p, Q); p.threads.wake(); };
  // work is waiting on Q: the run loop that drains it (its port; for a queue under the main queue, the main queue's port), or the worker pool
  const announce = (p, Q) => { if (Q.port) ctx.machPorts.poke(Q.port); else if (mainBound(Q)) { const M = queues.get(mainQueue(p)); if (M?.port) ctx.machPorts.poke(M.port); } else ensureWorkers(p); };
  const ready = Q => { if (!Q.items.length || Q.inactive || Q.suspended || (Q.target && chainHeld(Q))) return false; if (Q.serial) return !Q.running && !Q.inner; if (Q.barrierActive) return false; return !Q.items[0].barrier || (Q.running === 0 && Q.inner === 0); };
  const began = (Q, item) => { Q.running++; Q.busy = true; if (item.barrier) Q.barrierActive = true; if (Q.target) { item.under = ancestors(Q); for (const T of item.under) T.inner++; } };   // the chain as it is now: a retarget while it runs does not move it
  const ended = (Q, item) => { Q.running--; Q.busy = Q.running > 0; if (item.barrier) Q.barrierActive = false; if (item.under) { for (const T of item.under) T.inner--; item.under = undefined; } };
  // A work item is { fn, args, before?, after? } (before() false: skip it). Items run as TOP-LEVEL guest calls, never nested in JavaScript: the lab function that
  // starts one sets the argument registers and X30 to a continuation (a lab function of its own) and jumps to fn; the item returns into the continuation, which
  // finishes it and starts the next or returns to whoever called the draining function. A wait inside an item (a host event, a mutex, mach_msg) is therefore at the
  // top of the thread's own run and can return to the embedder (launchSliced) instead of holding the JavaScript stack. runNested is for the few callers that need
  // the item's effect before they return (dispatch_apply, once).
  const runNested = (p, Q, item, t) => {
    const prev = t.dispatchQueue; t.dispatchQueue = Q; began(Q, item);
    try { if (!item.before || item.before() !== false) p.call(item.fn, item.args); } finally { ended(Q, item); t.dispatchQueue = prev; item.after?.(); if (item.release) p.call(item.release.fn, item.release.args); p.threads.wake(); }
  };
  const startItem = (p, c, Q, item, t, continuation) => {
    (t.dq ??= []).push({ Q, item, prev: t.dispatchQueue }); t.dispatchQueue = Q; began(Q, item);
    if (item.before && item.before() === false) { c.jumpTo = continuation; return; }   // skipped: straight to the continuation, which finishes it
    item.args.forEach((v, i) => { c.x[i] = BigInt.asUintN(64, BigInt(v)); });
    c.x[30] = BigInt(continuation); c.jumpTo = item.fn;
  };
  // finishing an item: its lab-side effects now; its guest-side release (the block's _Block_release) is returned, for the continuation to run as a top-level
  // call too (chain): a release nested in JavaScript could wait (a dealloc taking objc's runtime lock) with the thread unable to suspend, holding the stack
  const finishItem = (p, t) => { const cur = t.dq.pop(); ended(cur.Q, cur.item); t.dispatchQueue = cur.prev; cur.item.after?.(); p.threads.wake(); return cur.item.release ?? null; };
  const chain = (c, release, next) => { if (!release) { c.jumpTo = next; return; } release.args.forEach((v, i) => { c.x[i] = BigInt.asUintN(64, BigInt(v)); }); c.x[30] = BigInt(next); c.jumpTo = release.fn; };
  const finishNested = (p, t) => { const release = finishItem(p, t); if (release) p.call(release.fn, release.args); };   // where the continuation must compute after the release
  const runItem = (p, Q, item, t) => runNested(p, Q, item, t);
  // the timers due now, in deadline order (equal deadlines in the order they were set): two dispatch_after items onto one queue run as their deadlines fall,
  // also when both fell due before this look (a slow slice), as libdispatch's timer heap gives them
  const dueTimers = p => { const now = p.now(), due = []; for (let i = 0; i < timers.length;) { if (timers[i].at <= now) due.push(timers.splice(i, 1)[0]); else i++; }
    due.sort((x, y) => x.at - y.at); for (const t of due) { const Q = queueOf(p, t.queue, t.from); Q.items.push(t.item); announce(p, Q); } };
  const nextTimer = () => timers.reduce((m, t) => Math.min(m, t.at), Infinity);
  const pick = (p, main) => { dueTimers(p); dueLevel(p); for (const Q of queues.values()) if (!Q.runloop && (Q.target ? mainBound(Q) : Q.main) === main && ready(Q)) return Q; return null; };
  // The worker pool, as libdispatch's on the kernel's workqueue: up to cpuCount workers are made as work arrives (the lab's first ones, as before). Past that, a
  // thread is added only when work is ready, no worker is idle and the workers there are cannot take it: a private serial queue targets the OVERCOMMIT root
  // queue, so its work gets a thread whatever the others do (up to the workqueue's 512 threads); the global queues and private concurrent queues are
  // constrained: a thread is added while fewer than cpuCount workers are active (a worker blocked in a wait does not count) and the constrained ones are
  // fewer than 64 (xnu's wq_max_constrained_threads). Without it, cpuCount workers blocked (on a semaphore, a lock, a dispatch_sync onto the main queue)
  // left a serial queue's work unrun, and a dispatch_sync onto that queue waited forever where a device runs it (tests/src/dispatch-pool.c).
  const OVERCOMMIT_MAX = 512, CONSTRAINED_MAX = 64;
  const overcommit = Q => (Q.serial && !Q.global) || !!Q.overcommitRoot;   // a private serial queue, or an overcommit root queue (DISPATCH_QUEUE_OVERCOMMIT)
  const ensureWorkers = p => {
    const all = [...p.threads.threads.values()].filter(t => t.dispatchWorker && t.state !== 'done');
    if (workers < ctx.device.cpuCount && all.length < ctx.device.cpuCount) return addWorker(p, false);
    if (all.some(t => t.workerIdle)) return;   // an idle worker takes the work when it looks
    let over = false, any = false; dueTimers(p); for (const Q of queues.values()) if (!Q.runloop && !(Q.target ? mainBound(Q) : Q.main) && ready(Q)) { any = true; if (overcommit(Q)) { over = true; break; } }
    if (!any) return;
    if (over) { if (all.length < OVERCOMMIT_MAX) addWorker(p, true); return; }
    const active = all.filter(t => t.state !== 'waiting' && !t.syncBlocked).length, constrained = all.filter(t => !t.overcommitWorker).length;
    if (active < ctx.device.cpuCount && constrained < CONSTRAINED_MAX) addWorker(p, false);
  };
  const addWorker = (p, over) => {
    workers++;
    const entry = p.hostEntry('dispatch:worker', workerBody);
    const self = p.threads.create(entry, 0), rec = p.threads.byPthread(self); rec.dispatchWorker = true; rec.overcommitWorker = over; rec.workerIdle = true; p.memory.writePtr(rec.tp, self);
    p.threads.onWorkerBlocked ??= () => ensureWorkers(p);   // a worker began a wait (engine/threads.js wait): the work it leaves may need another thread
  };
  const workerBody = (p, c) => {   // a worker thread's whole life: run work while there is any, wait for more (suspended), never return
    const t = p.threads.current, Q = pick(p, false);
    t.workerIdle = !Q;
    if (!Q) { if (p.threads.wait(c, () => pick(p, false) !== null, { what: 'a dispatch worker waiting for work', wakeAt: nextTimer, external: true }) === BLOCKED) return BLOCKED; c.jumpTo = p.hostEntry('dispatch:worker', workerBody); return; }
    startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:worker-continue', workerContinue));
  };
  const workerContinue = (p, c) => { chain(c, finishItem(p, p.threads.current), p.hostEntry('dispatch:worker', workerBody)); };
  const mainLoop = (p, c) => {   // the main thread serves the main queue forever (dispatch_main never returns; exit() from a work item ends the process)
    const t = p.threads.current; if (!t.main) throw new APKError('dispatch_main called off the main thread', { kind: 'process-abort' });
    t.inMainQueue = true;
    const Q = pick(p, true);
    if (Q) { startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:main-continue', mainContinue)); return; }
    if (p.threads.wait(c, () => pick(p, true) !== null, { what: 'dispatch_main (the main queue has no work and nothing else can add any)', wakeAt: nextTimer, external: true }) === BLOCKED) return BLOCKED;   // launchSliced: back to the embedder; retried
    c.jumpTo = p.hostEntry('dispatch:main-loop', mainLoop);
  };
  const mainContinue = (p, c) => { chain(c, finishItem(p, p.threads.current), p.hostEntry('dispatch:main-loop', mainLoop)); };
  lib.dispatch_main = mainLoop;
  ctx.dispatchNextTimer = nextTimer;
  // ---- CoreFoundation's run loop integration (libdispatch's _4CF SPI): the main queue and run-loop queues announce work with a message on a port the run loop
  // waits on (mach_msg); the run loop then drains them. The port's queue limit is 1, as libdispatch's: one pending wake-up is enough.
  const mainWaiting = p => { let k = 0; for (const Q of queues.values()) if (!Q.runloop && (Q.main || (Q.target && mainBound(Q)))) k += Q.items.length; return k; };
  const portFor = (p, Q) => { if (!Q.port) { Q.port = ctx.machPorts.allocate(); const e = null; void e; ctx.machPorts.setQlimit?.(Q.port, 1); } if (Q.items.length) ctx.machPorts.poke(Q.port); return Q.port; };
  lib._dispatch_get_main_queue_port_4CF = p => portFor(p, queues.get(mainQueue(p)));
  lib._dispatch_main_queue_callback_4CF = (p, c) => {   // drains what the main queue holds now (items enqueued meanwhile wait for the next wake-up, which they poke)
    const t = p.threads.current; dueTimers(p); dueLevel(p);
    const Q = pick(p, true), waiting = mainWaiting(p); if (!Q) return;   // the main queue's items and those of the queues under it
    (t.cf ??= []).push({ remaining: waiting, savedLR: Number(c.x[30]), prevInMain: t.inMainQueue }); t.inMainQueue = true;
    startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:4cf-continue', cfContinue));
  };
  const cfContinue = (p, c) => {
    const t = p.threads.current;
    chain(c, finishItem(p, t), p.hostEntry('dispatch:4cf-next', cfNext));
  };
  const cfNext = (p, c) => {
    const t = p.threads.current, M = queues.get(mainQueue(p));
    const st = t.cf[t.cf.length - 1], Q = --st.remaining > 0 ? pick(p, true) : null;
    if (Q) { startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:4cf-continue', cfContinue)); return; }
    t.cf.pop(); t.inMainQueue = st.prevInMain; if (mainWaiting(p) && M.port) ctx.machPorts.poke(M.port);
    c.jumpTo = st.savedLR;   // back to the run loop that called the callback
  };
  lib._dispatch_runloop_root_queue_create_4CF = (p, c) => { const a = newQueue(p, n(c, 0) ? p.readString(n(c, 0)) : 'runloop-queue'); const Q = queues.get(a); Q.runloop = true; portFor(p, Q); return a; };
  lib._dispatch_runloop_root_queue_get_port_4CF = (p, c) => portFor(p, queueOf(p, c.x[0]));
  lib._dispatch_runloop_root_queue_wakeup_4CF = (p, c) => { ctx.machPorts.poke(portFor(p, queueOf(p, c.x[0]))); };
  lib._dispatch_runloop_root_queue_perform_4CF = (p, c) => {
    const Q = queueOf(p, c.x[0]), t = p.threads.current; dueTimers(p); if (!Q.items.length) return 0;
    (t.performs ??= []).push({ Q, savedLR: Number(c.x[30]) }); startItem(p, c, Q, Q.items.shift(), t, p.hostEntry('dispatch:perform-continue', performContinue));
  };
  const performContinue = (p, c) => {
    const t = p.threads.current;
    chain(c, finishItem(p, t), p.hostEntry('dispatch:perform-done', performDone));
  };
  const performDone = (p, c) => { const t = p.threads.current, st = t.performs.pop(); c.x[0] = st.Q.items.length ? 1n : 0n; c.jumpTo = st.savedLR; };
  const callFn = (p, fn, arg) => ({ fn, args: [arg] });
  const blockCopy = (p, b) => Number(p.call(p.dyld.lookupIn({ hle: p.dyld.hle.get('/usr/lib/libSystem.B.dylib') }, '__Block_copy'), [b]));
  const blockRun = (p, b) => { const copy = blockCopy(p, b), release = p.dyld.lookupIn({ hle: p.dyld.hle.get('/usr/lib/libSystem.B.dylib') }, '__Block_release'); return { fn: p.memory.readPtr(copy + 16), args: [copy], release: { fn: release, args: [copy] } }; };
  lib.dispatch_async_f = (p, c) => enqueue(p, c.x[0], callFn(p, n(c, 2), n(c, 1)));
  lib.dispatch_async = (p, c) => enqueueOn(p, queueOf(p, c.x[0]), blockRun(p, n(c, 1)));
  lib.dispatch_async_swift_job = (p, c) => { const job = n(c, 1), meta = p.memory.readPtr(job); enqueue(p, c.x[0], { fn: p.memory.readPtr(meta + 48), args: [job, 0, 0] }); };
  // dispatch_after: DISPATCH_TIME_FOREVER returns at once and never runs the work (whatever the queue, NULL included); otherwise the queue is used at the call
  // (a NULL queue crashes there on a device, measured on macOS), so it is checked there, not when the deadline passes on another thread
  const after = (p, c, item) => { if (c.x[0] === FOREVER) return; const q = n(c, 1), Q = queueOf(p, q), at = deadlineMs(p, c.x[0]);
    timers.push({ at, queue: q, from: entry, item: item(), ...(embedderPoll(p, Q, at) ? { embedderPoll: true } : {}) }); p.threads.wake(); ensureWorkers(p); };
  // The embedder's poll timer. A host event loop (the SwiftUI and UIKit hosts' pump: swiftui_host_next_event / uikit_host_next_event) that is told "nothing yet,
  // ask again in N ms" (the host's `wait` answer, ctx.dispatchEmbedderWait) queues its next pump with dispatch_after onto the main queue, and the main thread then
  // sleeps in its run loop until that timer. That one timer, and no other, may be brought forward by the embedder when it posts an event (a touch, a wheel step,
  // a key, a resized screen: ctx.dispatchEmbedderWake), so the event is handled at once instead of when the poll's time is up, as a device's run loop wakes on
  // its event port. It is the first dispatch_after onto the main queue the same thread makes within a few lab calls of the answer, with the deadline the
  // answer named; any other timer keeps its time. No time is invented for the app: the pump runs earlier, never anything the app scheduled.
  let pollArm = null;
  const embedderPoll = (p, Q, at) => {
    const a = pollArm; if (!a) return false; pollArm = null;
    const is = Q.main && a.tid === p.threads.current.tid && p.hostSeq - a.seq <= 32 && at >= a.at - 1 && at <= a.at + 5; if (is) polls++;
    return is;
  };
  let polls = 0; ctx.dispatchEmbedderPolls = () => polls;   // how many poll timers were recognized (0: the host's event loop does not poll this way; its waits run their time)
  ctx.dispatchEmbedderWait = (p, ms) => { pollArm = { tid: p.threads.current.tid, at: p.now() + ms, seq: p.hostSeq }; };
  ctx.dispatchEmbedderPollArmed = () => timers.some(t => t.embedderPoll);
  ctx.dispatchEmbedderWake = p => {   // returns how many poll timers it brought forward (0 or 1)
    let k = 0; const now = p.now(); for (const t of timers) if (t.embedderPoll) { t.embedderPoll = false; if (t.at > now) { t.at = now; k++; } }
    if (k) { dueTimers(p); p.threads.wake(); }
    return k;
  };
  lib.dispatch_after_f = (p, c) => after(p, c, () => callFn(p, n(c, 3), n(c, 2)));
  lib.dispatch_after = (p, c) => after(p, c, () => blockRun(p, n(c, 2)));
  // what a dispatch_sync waits for, for a stall report (macho/stall.js): the threads running a block on the queue or on a serial queue up its target chain,
  // and the queue's own state (kind, items queued, suspension, activation, target, the worker pool when its items wait for a thread)
  const queueWait = (p, Q, t) => {
    const serialUp = [Q, ...ancestors(Q)].filter(X => X === Q || (X.serial && !X.global)), holders = [];
    for (const u of p.threads.threads.values()) { if (u === t || u.state === 'done') continue; const mine = [...(u.dq ?? []).map(d => d.Q)]; if (mine.some(X => serialUp.some(S => X === S || ancestors(X).includes(S)))) holders.push(u.tid); }
    const pool = [...p.threads.threads.values()].filter(u => u.dispatchWorker && u.state !== 'done');
    const parts = [Q.serial ? 'serial' : 'concurrent', holders.length ? `running a block on ${holders.map(h => `thread ${h}`).join(', ')}` : Q.running ? `${Q.running} running` : 'nothing running', `${Q.items.length} items queued`];
    if (Q.suspended) parts.push(`suspended (count ${Q.suspended})`); if (Q.inactive) parts.push('inactive (never activated)'); if (Q.barrierActive) parts.push('a barrier runs');
    parts.push(Q.target ? `target [${Q.target.label}]${chainHeld(Q) ? ' (holds it back)' : ''}` : 'target: a root queue');
    if (Q.items.length && !holders.length && !Q.suspended && !Q.inactive) parts.push(`its items wait for a worker thread (pool ${pool.length}: ${pool.filter(u => u.workerIdle).length} idle, ${pool.filter(u => !u.workerIdle && (u.state === 'waiting' || u.syncBlocked)).length} blocked)`);
    return { holders, note: `[${Q.label}] ${parts.join('; ')}` };
  };
  ctx.queueWait = queueWait;
  // runs on the calling thread once the queue lets it, as libdispatch's sync does: on a serial queue (or as a barrier on a concurrent one) when nothing runs
  // or waits ahead of it; as plain work on a concurrent queue when no barrier runs or waits ahead of it
  const sync = (p, c, q, item, barrier = false) => {
    const Q = queueOf(p, q), t = p.threads.current, exclusive = Q.serial || (barrier && !Q.global);
    if (Q.target) {   // a serial queue up Q's chain that this thread is running an item under: the sync could never start (libdispatch crashes the same way)
      const mine = new Set(); for (const e of [...(t.dq ?? []).map(d => d.Q), t.dispatchQueue]) for (let X = e; X; X = X.target) mine.add(X);
      const T = ancestors(Q).find(X => X.serial && !X.global && mine.has(X));
      if (T) throw new APKError(`dispatch_${barrier ? 'barrier_' : ''}sync onto [${Q.label}], whose target [${T.label}] this thread already runs: deadlock (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' });
    }
    if (exclusive && current(p) === Q) throw new APKError(`dispatch_${barrier ? 'barrier_' : ''}sync onto the queue it runs on [${Q.label}]: deadlock (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' });
    // a queue bound to the main thread (the main queue, or one under it) from another thread: the block runs on the main thread, as libdispatch hands a
    // thread-bound queue's sync to its thread, and this thread waits for it (a main thread that waits for this one is a deadlock, as on a device)
    if (!t.main && mainBound(Q)) {
      if (!t.syncToMain) { const box = t.syncToMain = { done: false }, it = item(); if (barrier && !Q.serial && !Q.global) it.barrier = true; enqueue(p, q, { ...it, after: () => { box.done = true; it.after?.(); } }); }
      const box = t.syncToMain, got = p.threads.wait(c, () => box.done, { what: () => `dispatch_${barrier ? 'barrier_' : ''}sync onto [${Q.label}] (it runs on the main thread)`, external: true, on: () => ({ holders: [...p.threads.threads.values()].filter(u => u.main).map(u => u.tid), note: `the main thread runs it when it serves the main queue (${queues.get(mainQueue(p))?.items.length ?? 0} items queued there)` }) });
      if (got === BLOCKED) return BLOCKED; t.syncToMain = undefined; return;
    }
    const canRun = () => !Q.inactive && !Q.suspended && !(Q.target && chainHeld(Q)) && (exclusive ? !Q.running && !Q.inner && !Q.items.length : !Q.barrierActive && !Q.items.some(i => i.barrier));
    const got = p.threads.wait(c, canRun, { what: () => `dispatch_${barrier ? 'barrier_' : ''}sync onto [${Q.label}]`, on: () => queueWait(p, Q, t) }); if (got === BLOCKED) return BLOCKED;
    const it = item(); if (barrier && !Q.serial && !Q.global) it.barrier = true;
    (t.syncs ??= []).push(Number(c.x[30])); startItem(p, c, Q, it, t, p.hostEntry('dispatch:sync-continue', syncContinue));
  };
  const syncContinue = (p, c) => { const t = p.threads.current; chain(c, finishItem(p, t), t.syncs.pop()); };
  lib.dispatch_sync_f = (p, c) => { const fn = n(c, 2), arg = n(c, 1); return sync(p, c, c.x[0], () => callFn(p, fn, arg)); };
  // ---- dispatch blocks (dispatch_block_create ...: DispatchWorkItem): a block object of the lab whose invoke runs the caller's block (unless it was
  // cancelled first), then marks it done the first time, wakes dispatch_block_wait and submits the dispatch_block_notify blocks. It is a heap block whose refcount is latched (Block_copy and
  // Block_release keep it as it is): it lives as long as the process, as the lab's dispatch objects do (TOLERANT-ANSWERS.md, dispatch lifetimes).
  const dblocks = new Map();   // wrapper -> { inner, done, started, canceled, notify: [[queue, block]] }
  const BLOCK_IS_GLOBAL = 1 << 28, BLOCK_NEEDS_FREE = 1 << 24, BLOCK_REFCOUNT_MASK = 0xfffe;
  const dblockFinish = (p, b) => {
    const first = !b.done; b.done = true; if (!first) return; p.threads.wake();
    for (const [q, nb] of b.notify.splice(0)) enqueue(p, q, blockRun(p, nb));
  };
  const dblockContinue = (p, c) => {
    const st = p.threads.current.dblocks.pop();
    dblockFinish(p, st.b);
    c.jumpTo = st.savedLR;
  };
  const dblockInvoke = (p, c) => {
    const b = dblocks.get(n(c, 0)); if (!b) throw new APKError(`dispatch block invoke of an unknown block 0x${n(c, 0).toString(16)} (known ${[...dblocks.keys()].map(k => k.toString(16)).join(' ')})`, { kind: 'libsystem-dispatch' });
    if (b.canceled) { dblockFinish(p, b); return; }
    (p.threads.current.dblocks ??= []).push({ b, savedLR: Number(c.x[30]) });
    c.x[0] = BigInt.asUintN(64, BigInt(b.inner));
    c.x[30] = BigInt(p.hostEntry('dispatch_block.continue', dblockContinue));
    c.jumpTo = p.memory.readPtr(b.inner + 16);
  };
  const dblockCreate = (p, inner) => {
    const mem = p.memory, w = p.malloc(40), desc = p.malloc(16); mem.fill(w, 0, 40); mem.fill(desc, 0, 16); mem.write64(desc + 8, 40n);
    mem.writePtr(w, p.dyld.lookupIn({ hle: p.dyld.hle.get('/usr/lib/libSystem.B.dylib') }, '__NSConcreteMallocBlock')); mem.writeU32(w + 8, BLOCK_NEEDS_FREE | BLOCK_REFCOUNT_MASK);   // a heap block (__NSMallocBlock__, as Apple's) whose refcount is latched at its maximum: libclosure's Block_copy returns it and Block_release never frees it
    mem.writePtr(w + 16, p.hostEntry('dispatch_block.invoke', dblockInvoke)); mem.writePtr(w + 24, desc); mem.writePtr(w + 32, inner);
    dblocks.set(w, { inner: blockCopy(p, inner), done: false, canceled: false, notify: [] }); return w;
  };
  const dblock = (p, b) => { const r = dblocks.get(b); if (!r) throw new APKError(`dispatch block function on 0x${b.toString(16)}, which dispatch_block_create did not make (an undefined behavior on a device)`, { kind: 'libsystem-dispatch' }); return r; };
  lib.dispatch_block_create = (p, c) => dblockCreate(p, n(c, 1));   // (flags, block): the flags only change QoS and voucher propagation, which the lab does not have
  lib.dispatch_block_create_with_qos_class = (p, c) => dblockCreate(p, n(c, 3));   // (flags, qos, relative priority, block)
  lib.dispatch_block_perform = (p, c) => { const b = n(c, 1); c.x[0] = BigInt.asUintN(64, BigInt(b)); c.jumpTo = p.memory.readPtr(b + 16); };
  lib.dispatch_block_cancel = (p, c) => { dblock(p, n(c, 0)).canceled = true; };
  lib.dispatch_block_testcancel = (p, c) => dblock(p, n(c, 0)).canceled ? 1 : 0;
  lib.dispatch_block_notify = (p, c) => { queueOf(p, n(c, 1)); const b = dblock(p, n(c, 0)); if (b.done) enqueue(p, c.x[1], blockRun(p, n(c, 2))); else b.notify.push([c.x[1], n(c, 2)]); };
  // dispatch_block_wait(block, timeout): 0 once it has run (or was cancelled and its turn came), non-zero at the deadline
  lib.dispatch_block_wait = (p, c) => {
    const b = dblock(p, n(c, 0)), t = p.threads.current, dl = t.blockDeadline ??= deadlineMs(p, c.x[1]);
    const got = p.threads.wait(c, () => b.done || p.now() >= dl, { what: () => `dispatch_block_wait at ${p.describe(n(c, 0))}`, deadline: dl, wakeAt: nextTimer, external: true });
    if (got === BLOCKED) return BLOCKED; t.blockDeadline = undefined; return b.done ? 0 : KERN_OPERATION_TIMED_OUT;
  };
  lib.dispatch_async_and_wait = (p, c) => lib.dispatch_sync(p, c);   // runs the block on the queue's behalf and returns when it has run, as dispatch_sync does here
  lib.dispatch_sync = (p, c) => { const b = n(c, 1); return sync(p, c, c.x[0], () => ({ fn: p.memory.readPtr(b + 16), args: [b] })); };
  // ---- barriers
  lib.dispatch_barrier_async = (p, c) => enqueue(p, c.x[0], { ...blockRun(p, n(c, 1)), barrier: true });
  lib.dispatch_barrier_async_f = (p, c) => enqueue(p, c.x[0], { ...callFn(p, n(c, 2), n(c, 1)), barrier: true });
  lib.dispatch_barrier_sync = lib.dispatch_barrier_async_and_wait = (p, c) => { const b = n(c, 1); return sync(p, c, c.x[0], () => ({ fn: p.memory.readPtr(b + 16), args: [b] }), true); };
  lib.dispatch_barrier_sync_f = lib.dispatch_barrier_async_and_wait_f = (p, c) => { const fn = n(c, 2), arg = n(c, 1); return sync(p, c, c.x[0], () => callFn(p, fn, arg), true); };
  lib.dispatch_assert_queue_barrier = (p, c) => { lib.dispatch_assert_queue(p, c); const Q = queueOf(p, c.x[0]);
    if (!Q.serial && !Q.global && !Q.barrierActive) throw new APKError(`dispatch_assert_queue_barrier: BUG IN CLIENT OF LIBDISPATCH: Block was expected to act as a barrier on queue [${Q.label}], from ${p.describe(Number(c.x[30]) - 4)}`, { kind: 'process-abort' }); };
  // ---- sources. Every type exists (its type object is a data symbol code binds at load). Events the lab delivers: timers; data add / or / replace
  // (dispatch_source_merge_data, coalesced until the handler runs); read and write readiness of a descriptor (pipes, files; level-triggered: it fires again
  // while the descriptor stays ready); a receive right with messages (mach_recv). Signal, process and memory-pressure sources are made and never fire: the lab
  // delivers no signal to the process, has no other process to watch, and is never under memory pressure. vnode and mach_send sources fail by name at creation
  // (the lab does not report file-system changes or dead names). A source is inactive until dispatch_activate / dispatch_resume, as on a device.
  const sources = new Map(), typeKind = new Map();
  const SOURCE_KINDS = ['timer', 'data_add', 'data_or', 'data_replace', 'read', 'write', 'signal', 'proc', 'memorypressure', 'mach_recv', 'mach_send', 'vnode'];
  for (const kind of SOURCE_KINDS) data[`_dispatch_source_type_${kind}`] = p => { const a = p.malloc(32); p.memory.fill(a, 0, 32); typeKind.set(a, kind); if (kind === 'timer') ctx.timerType = a; return a; };
  const sourceOf = (p, a) => { const s = sources.get(a); if (!s) throw new APKError(`dispatch: 0x${a.toString(16)} is not a dispatch source the lab made (${p.describe(a)})`, { kind: 'libsystem-dispatch' }); return s; };
  lib.dispatch_source_create = (p, c) => {
    const kind = typeKind.get(n(c, 0)); if (!kind) throw new APKError(`dispatch_source_create of type ${p.describe(n(c, 0))}, which is not a DISPATCH_SOURCE_TYPE_* object`, { kind: 'libsystem-dispatch' });
    if (kind === 'vnode' || kind === 'mach_send') throw new APKError(`dispatch_source_create(DISPATCH_SOURCE_TYPE_${kind.toUpperCase()}): the lab does not deliver ${kind === 'vnode' ? 'file-system change' : 'dead-name (send right)'} events`, { kind: 'libsystem-dispatch' });
    const a = p.malloc(64); p.memory.fill(a, 0, 64); ctx.osObject(p, a, 'OS_dispatch_source');
    sources.set(a, { addr: a, kind, handle: c.x[1], mask: c.x[2], queue: n(c, 3) ? queueOf(p, n(c, 3)) && n(c, 3) : defaultTarget(p), context: 0, data: 0n, pending: 0n, scheduled: false, active: false, suspended: 0, start: FOREVER, interval: FOREVER, handler: null, regHandler: null, cancelled: false });
    return a; };
  lib.dispatch_source_get_data = (p, c) => sourceOf(p, n(c, 0)).data;
  lib.dispatch_source_get_handle = (p, c) => sourceOf(p, n(c, 0)).handle;
  lib.dispatch_source_get_mask = (p, c) => sourceOf(p, n(c, 0)).mask;
  lib.dispatch_source_set_timer = (p, c) => { const s = sourceOf(p, n(c, 0)); s.start = c.x[1]; s.interval = c.x[2]; if (s.armed) arm(p, s); };
  const fnHandler = (s, fn) => () => ({ fn, args: [s.context] });
  const blockHandler = (p, b) => { const copy = blockCopy(p, b); return () => ({ fn: p.memory.readPtr(copy + 16), args: [copy] }); };
  lib.dispatch_source_set_event_handler_f = (p, c) => { const s = sourceOf(p, n(c, 0)); s.handler = n(c, 1) ? fnHandler(s, n(c, 1)) : null; };
  lib.dispatch_source_set_event_handler = (p, c) => { sourceOf(p, n(c, 0)).handler = n(c, 1) ? blockHandler(p, n(c, 1)) : null; };
  lib.dispatch_source_set_cancel_handler_f = (p, c) => { const s = sourceOf(p, n(c, 0)); s.cancelHandler = n(c, 1) ? fnHandler(s, n(c, 1)) : null; };
  lib.dispatch_source_set_cancel_handler = (p, c) => { sourceOf(p, n(c, 0)).cancelHandler = n(c, 1) ? blockHandler(p, n(c, 1)) : null; };
  lib.dispatch_source_set_registration_handler_f = (p, c) => { const s = sourceOf(p, n(c, 0)); s.regHandler = n(c, 1) ? fnHandler(s, n(c, 1)) : null; if (s.active && s.regHandler) enqueue(p, s.queue, s.regHandler()); };
  lib.dispatch_source_set_registration_handler = (p, c) => { const s = sourceOf(p, n(c, 0)); s.regHandler = n(c, 1) ? blockHandler(p, n(c, 1)) : null; if (s.active && s.regHandler) enqueue(p, s.queue, s.regHandler()); };
  lib.dispatch_source_cancel = (p, c) => { const s = sourceOf(p, n(c, 0)); if (s.cancelled) return; s.cancelled = true; for (let i = timers.length - 1; i >= 0; i--) if (timers[i].source === s) timers.splice(i, 1); if (s.cancelHandler && s.active) enqueue(p, s.queue, s.cancelHandler()); };
  lib.dispatch_source_testcancel = (p, c) => sourceOf(p, n(c, 0)).cancelled ? 1 : 0;
  // data sources: merges accumulate in `pending`; one event is queued at a time and takes what has accumulated when it runs
  lib.dispatch_source_merge_data = (p, c) => { const s = sourceOf(p, n(c, 0)), v = c.x[1];
    if (s.kind === 'data_add') s.pending = BigInt.asUintN(64, s.pending + v); else if (s.kind === 'data_or') s.pending |= v; else if (s.kind === 'data_replace') s.pending = v; else return;
    schedule(p, s); };
  const pipeRoom = 16384;   // a Darwin pipe's buffer (PIPE_SIZE): what a write source reports as the room left in a pipe
  const levelReady = s => s.kind === 'read' ? ctx.fdReady?.readable(Number(s.handle)) : s.kind === 'write' ? ctx.fdReady?.writable(Number(s.handle)) : s.kind === 'mach_recv' ? ctx.machPorts.pending(Number(s.handle)) : false;
  const levelData = s => s.kind === 'read' ? BigInt(ctx.fdReady.available(Number(s.handle))) : s.kind === 'write' ? BigInt(Math.max(0, pipeRoom - ctx.fdReady.buffered(Number(s.handle)))) : 0n;
  const isLevel = s => s.kind === 'read' || s.kind === 'write' || s.kind === 'mach_recv';
  const schedule = (p, s) => {
    if (!s.active || s.cancelled || s.suspended || s.scheduled || !s.handler) return;
    if (s.kind.startsWith('data_') && s.pending === 0n) return;
    s.scheduled = true; const h = s.handler();
    enqueue(p, s.queue, { ...h, before: () => { s.scheduled = false; if (s.cancelled || s.suspended) return false;
      if (s.kind.startsWith('data_')) { s.data = s.pending; s.pending = 0n; return true; }
      if (isLevel(s)) { if (!levelReady(s)) return false; s.data = levelData(s); } return true; } });
  };
  const dueLevel = p => { for (const s of sources.values()) if (isLevel(s) && s.active && !s.scheduled && !s.cancelled && !s.suspended && s.handler && levelReady(s)) schedule(p, s); };
  const activateSource = (p, s) => {
    if (s.active) return; s.active = true;
    if (s.regHandler && !s.cancelled) enqueue(p, s.queue, s.regHandler());
    if (s.cancelled) { if (s.cancelHandler) enqueue(p, s.queue, s.cancelHandler()); return; }
    resumeSource(p, s);
  };
  const resumeSource = (p, s) => { if (s.kind === 'timer') arm(p, s); else if (isLevel(s)) { ensureWorkers(p); dueLevel(p); p.threads.wake(); } else schedule(p, s); };
  const arm = (p, s) => {
    s.armed = true; for (let i = timers.length - 1; i >= 0; i--) if (timers[i].source === s) timers.splice(i, 1);
    if (s.start === FOREVER || s.cancelled) return;
    const fire = at => timers.push({ at, queue: s.queue, source: s, get item() { const h = s.handler?.() ?? { fn: 0, args: [] }; return { ...h, before: () => { if (s.cancelled || s.suspended || !h.fn) return false; s.data = 1n; if (s.interval !== FOREVER) fire(p.now() + Number(s.interval) / 1e6); return true; } }; } });
    fire(deadlineMs(p, s.start)); ensureWorkers(p); p.threads.wake();
  };
  // ---- semaphores and groups (state in the lab; the guest object is a handle)
  const sems = new Map();
  lib.dispatch_semaphore_create = (p, c) => { const a = p.malloc(32); p.memory.fill(a, 0, 32); ctx.osObject(p, a, 'OS_dispatch_semaphore'); sems.set(a, { value: Number(BigInt.asIntN(64, c.x[0])) }); return a; };
  lib.dispatch_semaphore_signal = (p, c) => { const s = semOf(p, n(c, 0)); s.value++; p.threads.wake(); return 0; };
  lib.dispatch_semaphore_wait = (p, c) => { const s = semOf(p, n(c, 0)), t = p.threads.current, dl = t.semDeadline ??= deadlineMs(p, c.x[1]); const got = p.threads.wait(c, () => s.value > 0 || p.now() >= dl, { what: () => `dispatch_semaphore_wait at ${p.describe(n(c, 0))}`, deadline: dl, wakeAt: nextTimer, external: true, on: () => ({ holders: [], note: `a semaphore (value ${s.value}): any thread may signal it, none holds it` }) }); if (got === BLOCKED) return BLOCKED; t.semDeadline = undefined; if (s.value > 0) { s.value--; return 0; } return KERN_OPERATION_TIMED_OUT; };
  const groups = new Map();
  // a semaphore or group argument that is not one: NULL or another address crashes in libdispatch on a device; the lab stops at the call by name
  const objOf = (map, what) => (p, a) => { const o = map.get(a); if (o) return o; throw new APKError(`${callSite(p)} on ${a ? `0x${a.toString(16)}, which is not a dispatch ${what} the lab made (${p.describe(a)})` : `a NULL ${what}: libdispatch dereferences it (EXC_BAD_ACCESS on a device)`}`, { kind: 'libsystem-dispatch', function: entry?.name ?? null }); };
  const semOf = objOf(sems, 'semaphore'), groupOf = objOf(groups, 'group');
  lib.dispatch_group_create = p => { const a = p.malloc(32); p.memory.fill(a, 0, 32); ctx.osObject(p, a, 'OS_dispatch_group'); groups.set(a, { count: 0, notify: [] }); return a; };
  const leave = (p, g) => { g.count--; if (!g.count) { for (const nfy of g.notify.splice(0)) enqueue(p, nfy.queue, nfy.item); p.threads.wake(); } };
  lib.dispatch_group_enter = (p, c) => { groupOf(p, n(c, 0)).count++; };
  lib.dispatch_group_leave = (p, c) => leave(p, groupOf(p, n(c, 0)));
  lib.dispatch_group_async_f = (p, c) => { queueOf(p, n(c, 1)); const g = groupOf(p, n(c, 0)), item = callFn(p, n(c, 3), n(c, 2)); g.count++; enqueue(p, c.x[1], { ...item, after: () => leave(p, g) }); };
  lib.dispatch_group_async = (p, c) => { queueOf(p, n(c, 1)); const g = groupOf(p, n(c, 0)), q = c.x[1], item = blockRun(p, n(c, 2)); g.count++; enqueue(p, q, { ...item, after: () => leave(p, g) }); };
  lib.dispatch_group_notify_f = (p, c) => { queueOf(p, n(c, 1)); const g = groupOf(p, n(c, 0)), nfy = { queue: n(c, 1), item: callFn(p, n(c, 3), n(c, 2)) }; if (!g.count) enqueue(p, nfy.queue, nfy.item); else g.notify.push(nfy); };
  lib.dispatch_group_notify = (p, c) => { queueOf(p, n(c, 1)); const g = groupOf(p, n(c, 0)), nfy = { queue: n(c, 1), item: blockRun(p, n(c, 2)) }; if (!g.count) enqueue(p, nfy.queue, nfy.item); else g.notify.push(nfy); };
  // the deadline is fixed at the first entry: a retried wait keeps it
  lib.dispatch_group_wait = (p, c) => { const g = groupOf(p, n(c, 0)), t = p.threads.current, dl = t.groupDeadline ??= deadlineMs(p, c.x[1]); const got = p.threads.wait(c, () => g.count === 0 || p.now() >= dl, { what: 'dispatch_group_wait', deadline: dl, wakeAt: nextTimer, external: true, on: () => ({ holders: [], note: `a group with ${g.count} entries not left` }) }); if (got === BLOCKED) return BLOCKED; t.groupDeadline = undefined; return g.count === 0 ? 0 : KERN_OPERATION_TIMED_OUT; };
  const applyStep = (p, c) => {
    const t = p.threads.current, st = t.applies[t.applies.length - 1];
    if (st.i >= st.count) { t.applies.pop(); c.jumpTo = st.savedLR; return; }
    const idx = st.i++;
    c.x[0] = BigInt.asUintN(64, BigInt(st.arg));
    c.x[1] = BigInt(idx);
    c.x[30] = BigInt(p.hostEntry('dispatch:apply-step', applyStep));
    c.jumpTo = st.fn;
  };
  const startApply = (p, c, count, fn, arg) => {
    if (count <= 0) return;
    (p.threads.current.applies ??= []).push({ i: 0, count, fn, arg, savedLR: Number(c.x[30]) });
    applyStep(p, c);
  };
  ctx.dispatchApply = startApply;
  lib.dispatch_apply_f = (p, c) => { startApply(p, c, n(c, 0), n(c, 3), n(c, 2)); };   // suspendable top-level iterations (no cpu.nested > 0)

  // ---- dispatch data: an immutable list of leaves, each a contiguous region of guest memory (a leaf is itself a data object, the "region" apply hands out).
  // DISPATCH_DATA_DESTRUCTOR_DEFAULT copies the bytes; FREE, MUNMAP, NONE and a block take the buffer as it is. The objects live as long as the process (the lab's
  // dispatch objects are never freed: TOLERANT-ANSWERS.md, dispatch lifetimes), so a destructor never runs; the empty object is one shared object.
  const datas = new Map();   // address -> { leaves: [leaf address], size, ptr (leaves only) }
  const newData = (p, info) => { const a = p.malloc(64); p.memory.fill(a, 0, 64); ctx.osObject(p, a, 'OS_dispatch_data'); datas.set(a, info); return a; };
  const leaf = (p, ptr, size) => { const a = newData(p, { leaves: [], size, ptr }); datas.get(a).leaves.push(a); return a; };
  let empty = 0; const emptyData = p => { if (!empty) { empty = p.malloc(64); p.memory.fill(empty, 0, 64); ctx.osObject(p, empty, 'OS_dispatch_data_empty'); datas.set(empty, { leaves: [], size: 0 }); } return empty; };
  data._dispatch_data_empty = p => emptyData(p);
  const markers = new Map();   // the DISPATCH_DATA_DESTRUCTOR_* values: global blocks that only mark the kind (libdispatch's crash if called)
  for (const kind of ['free', 'munmap', 'none', 'vm_deallocate', 'inline']) data[`_dispatch_data_destructor_${kind}`] = p => {
    const slot = p.malloc(16), blk = p.malloc(32), desc = p.malloc(16); p.memory.fill(blk, 0, 32); p.memory.fill(desc, 0, 16); p.memory.write64(desc + 8, 32n);
    p.memory.writePtr(blk, p.dyld.lookupIn({ hle: p.dyld.hle.get('/usr/lib/libSystem.B.dylib') }, '__NSConcreteGlobalBlock')); p.memory.writeU32(blk + 8, BLOCK_IS_GLOBAL);
    p.memory.writePtr(blk + 16, p.hostEntry(`dispatch_data_destructor_${kind}`, () => { throw new APKError(`DISPATCH_DATA_DESTRUCTOR_${kind.toUpperCase()} was called as a block: it only names a destructor (libdispatch crashes the same way)`, { kind: 'process-abort' }); }));
    p.memory.writePtr(blk + 24, desc); p.memory.writePtr(slot, blk); markers.set(blk, kind); return slot; };
  const dataOf = (p, a) => { if (a === empty && empty) return datas.get(empty); const d = datas.get(a); if (!d) throw new APKError(`dispatch: 0x${a.toString(16)} is not a dispatch_data_t the lab made (${p.describe(a)})`, { kind: 'libsystem-dispatch' }); return d; };
  ctx.dispatchData = { make: (p, bytes) => { if (!bytes.length) return emptyData(p); const buf = p.malloc(bytes.length); p.memory.copyIn(buf, bytes); return leaf(p, buf, bytes.length); },
    bytes: (p, a) => { const d = dataOf(p, a), out = new Uint8Array(d.size); let o = 0; for (const l of d.leaves) { const L = datas.get(l); out.set(p.memory.bytes(L.ptr, L.size), o); o += L.size; } return out; } };
  lib.dispatch_data_create = (p, c) => {
    const buf = n(c, 0), size = n(c, 1), destructor = n(c, 3), kind = destructor ? markers.get(destructor) ?? 'block' : 'default';
    if (kind === 'free' && size === 0 && buf) p.free?.(buf);
    if (size === 0) return emptyData(p);
    if (kind === 'default') { const copy = p.malloc(size); p.memory.copyIn(copy, p.memory.bytes(buf, size).slice()); return leaf(p, copy, size); }
    if (kind === 'block') blockCopy(p, destructor);   // kept with the data: it would run on the given queue when the data is released, which the lab never does
    return leaf(p, buf, size); };
  lib.dispatch_data_get_size = (p, c) => dataOf(p, n(c, 0)).size;
  lib.dispatch_data_create_concat = (p, c) => { const a = dataOf(p, n(c, 0)), b = dataOf(p, n(c, 1)); if (!b.size) return n(c, 0); if (!a.size) return n(c, 1); return newData(p, { leaves: [...a.leaves, ...b.leaves], size: a.size + b.size }); };
  lib.dispatch_data_create_subrange = (p, c) => {
    const at = n(c, 0), d = dataOf(p, at), off = Number(c.x[1] > BigInt(d.size) ? BigInt(d.size) : c.x[1]), len = Math.min(Number(c.x[2] > BigInt(d.size) ? BigInt(d.size) : c.x[2]), d.size - off);
    if (len <= 0) return emptyData(p); if (off === 0 && len === d.size) return at;
    const out = []; let o = 0;
    for (const l of d.leaves) { const L = datas.get(l), lo = Math.max(off, o), hi = Math.min(off + len, o + L.size); if (lo < hi) out.push(lo === o && hi === o + L.size ? l : leaf(p, L.ptr + (lo - o), hi - lo)); o += L.size; }
    return out.length === 1 ? out[0] : newData(p, { leaves: out, size: len }); };
  lib.dispatch_data_create_map = (p, c) => {
    const at = n(c, 0), d = dataOf(p, at); let result = at, ptr = 0;
    if (d.leaves.length === 1) ptr = datas.get(d.leaves[0]).ptr;
    else if (d.size) { ptr = p.malloc(d.size); p.memory.copyIn(ptr, ctx.dispatchData.bytes(p, at)); result = leaf(p, ptr, d.size); }
    if (n(c, 1)) p.memory.writePtr(n(c, 1), ptr); if (n(c, 2)) p.memory.write64(n(c, 2), BigInt(d.size)); return result; };
  lib.dispatch_data_copy_region = (p, c) => {
    const d = dataOf(p, n(c, 0)), loc = Number(c.x[1]); let o = 0;
    for (const l of d.leaves) { const L = datas.get(l); if (loc < o + L.size) { if (n(c, 2)) p.memory.write64(n(c, 2), BigInt(o)); return l; } o += L.size; }
    throw new APKError(`dispatch_data_copy_region at ${loc}, past the end of a ${d.size}-byte object (BUG IN CLIENT OF LIBDISPATCH)`, { kind: 'process-abort' }); };
  // apply: the block runs for each region in order on the caller, (region, offset, buffer, size) -> bool; false stops it and apply returns false
  lib.dispatch_data_apply = (p, c) => {
    const d = dataOf(p, n(c, 0)), b = n(c, 1), invoke = p.memory.readPtr(b + 16); let o = 0;
    for (const l of d.leaves) { const L = datas.get(l); if (!(Number(p.call(invoke, [b, l, o, L.ptr, L.size]) & 0xffn))) return 0; o += L.size; }
    return 1; };
  lib.dispatch_data_apply_f = (p, c) => {
    const d = dataOf(p, n(c, 0)), ctxArg = n(c, 1), fn = n(c, 2); let o = 0;
    for (const l of d.leaves) { const L = datas.get(l); if (!(Number(p.call(fn, [ctxArg, l, o, L.ptr, L.size]) & 0xffn))) return 0; o += L.size; }
    return 1; };

  // ---- dispatch I/O: dispatch_read / dispatch_write and channels (stream or random access, on a descriptor or a path). The I/O itself runs as a work item
  // on a global queue: it reads or writes through the lab's descriptors (what read/pread/write/pwrite do), waiting while a pipe is empty, then submits the
  // handler to the caller's queue. A channel's cleanup handler runs once its operations are done and it is closed (or at once, with errno, when the path
  // could not be opened). A channel made from a descriptor leaves it open (its cleanup handler closes it, as on a device); one made from a path closes its own.
  const ioOps = new Map(); let ioSeq = 1;
  const keepBlock = (p, b) => { const copy = blockCopy(p, b); return { fn: p.memory.readPtr(copy + 16), copy }; };
  // for the lab's other libraries (libsystem/reachability.js): submitting work to a queue, keeping a block, the main and global queues
  ctx.dispatchHooks = { async: (p, q, fn, args) => enqueue(p, q, { fn, args }), keepBlock: (p, b) => keepBlock(p, b), mainQueue: p => mainQueue(p), globalQueue: (p, id) => globalQueue(p, id) };
  const callBlock = (p, q, blk, args) => enqueue(p, q, { fn: blk.fn, args: [blk.copy, ...args] });
  const guestErrno = p => p.memory.readU32(p.errnoAddress);
  // one call of a lab descriptor function (lib.read and friends) with the given arguments; never blocks (the caller waited for readiness); errno is restored
  const fdCall = (p, name, args) => { const saved = guestErrno(p), fake = { x: args.map(v => BigInt.asUintN(64, BigInt(v))) }; const r = Number(BigInt.asIntN(64, BigInt(lib[name](p, fake) ?? 0))); const err = r < 0 ? guestErrno(p) : 0; p.memory.writeU32(p.errnoAddress, saved); return { r, err }; };
  const CHUNK = 65536;
  // a read of up to `length` bytes (Infinity: to the end) at `offset` (null: the descriptor's position); `partial(bytes)` gets each chunk as it arrives
  const ioRead = (op, p, c) => {
    for (;;) {
      if (op.left <= 0) return { done: true };
      const fd = op.fd, pipe = ctx.fdReady?.isPipe(fd);
      if (pipe) { const got = p.threads.wait(c, () => ctx.fdReady.readable(fd), { what: () => `dispatch I/O reading descriptor ${fd} (an empty pipe)` }); if (got === BLOCKED) return BLOCKED; }
      const want = Math.min(op.left, CHUNK), buf = p.malloc(want);
      const { r, err } = op.offset === null ? fdCall(p, 'read', [fd, buf, want]) : fdCall(p, 'pread', [fd, buf, want, op.offset]);
      if (r < 0) return { done: true, error: err };
      if (r === 0) return { done: true };
      if (op.offset !== null) op.offset += r; op.left -= r; op.chunks.push(leaf(p, buf, r));
      if (pipe && op.partial) op.partial();
    }
  };
  const ioWrite = (op, p) => {
    while (op.pos < op.bytes.length) {
      const k = Math.min(CHUNK, op.bytes.length - op.pos), buf = p.malloc(k); p.memory.copyIn(buf, op.bytes.subarray(op.pos, op.pos + k));
      const { r, err } = op.offset === null ? fdCall(p, 'write', [op.fd, buf, k]) : fdCall(p, 'pwrite', [op.fd, buf, k, op.offset]);
      if (r < 0) return { error: err };
      op.pos += r; if (op.offset !== null) op.offset += r;
    }
    return { error: 0 };
  };
  const joined = (p, chunks) => chunks.length === 0 ? emptyData(p) : chunks.length === 1 ? chunks[0] : newData(p, { leaves: chunks.flatMap(l => datas.get(l).leaves), size: chunks.reduce((a, l) => a + datas.get(l).size, 0) });
  const ioBody = (p, c) => { const op = ioOps.get(n(c, 0)); const r = op.run(p, c); if (r === BLOCKED) return BLOCKED; ioOps.delete(n(c, 0)); };
  const submitIo = (p, run, after, q = globalQueue(p, 0)) => { const id = ioSeq++; ioOps.set(id, { run }); enqueue(p, q, { fn: p.hostEntry('dispatch:io', ioBody), args: [id], after }); };
  const remaining = (p, op) => op.pos >= op.bytes.length ? 0 : ctx.dispatchData.make(p, op.bytes.subarray(op.pos));
  lib.dispatch_read = (p, c) => {
    const fd = s32(c, 0), length = Number(c.x[1]), q = n(c, 2); queueOf(p, q); const blk = keepBlock(p, n(c, 3));
    const op = { fd, left: c.x[1] === 0xffffffffffffffffn ? Infinity : length, offset: null, chunks: [] };
    submitIo(p, (pp, cc) => { const r = ioRead(op, pp, cc); if (r === BLOCKED) return BLOCKED; callBlock(pp, q, blk, [joined(pp, op.chunks), r.error ?? 0]); });
  };
  lib.dispatch_write = (p, c) => {
    const fd = s32(c, 0), bytes = ctx.dispatchData.bytes(p, n(c, 1)), q = n(c, 2); queueOf(p, q); const blk = keepBlock(p, n(c, 3)), op = { fd, bytes, pos: 0, offset: null };
    submitIo(p, pp => { const r = ioWrite(op, pp); callBlock(pp, q, blk, [r.error ? remaining(pp, op) : 0, r.error]); });
  };
  const channels = new Map();   // address -> { type, fd, ownFd, error, base, pending, closed, cleanup, queue, cleaned }
  const STREAM = 0, RANDOM = 1;
  const channelOf = (p, a) => { const ch = channels.get(a); if (!ch) throw new APKError(`dispatch: 0x${a.toString(16)} is not a dispatch I/O channel the lab made (${p.describe(a)})`, { kind: 'libsystem-dispatch' }); return ch; };
  const newChannel = (p, info) => { const a = p.malloc(64); p.memory.fill(a, 0, 64); ctx.osObject(p, a, 'OS_dispatch_io'); channels.set(a, { pending: 0, closed: false, cleaned: false, error: 0, ioq: newQueue(p, 'com.apple.libdispatch-io.channelq'), ...info }); return a; };   // a channel's operations run in order on its own serial queue
  const cleanupIfDone = (p, ch) => { if (ch.cleaned || !ch.closed || ch.pending) return; ch.cleaned = true; if (ch.ownFd) fdCall(p, 'close', [ch.fd]); if (ch.cleanup) callBlock(p, ch.queue, ch.cleanup, [ch.error]); };
  const posOf = (p, fd) => { const r = fdCall(p, 'lseek', [fd, 0, 1]).r; return r < 0 ? 0 : r; };   // SEEK_CUR
  lib.dispatch_io_create = (p, c) => { const type = Number(c.x[0]), fd = s32(c, 1); return newChannel(p, { type, fd, ownFd: false, base: type === RANDOM ? posOf(p, fd) : 0, queue: n(c, 2), cleanup: n(c, 3) ? keepBlock(p, n(c, 3)) : null }); };
  lib.dispatch_io_create_with_path = (p, c) => {
    const type = Number(c.x[0]), path = p.readString(n(c, 1)), oflag = s32(c, 2), mode = u32(c, 3), queue = n(c, 4), cleanup = n(c, 5) ? keepBlock(p, n(c, 5)) : null;
    const saved = guestErrno(p), fd = ctx.openPathImpl(p, path, oflag, mode), err = fd < 0 ? guestErrno(p) : 0; p.memory.writeU32(p.errnoAddress, saved);
    const a = newChannel(p, { type, fd, ownFd: fd >= 0, base: 0, queue, cleanup, error: err });
    if (err) { const ch = channels.get(a); ch.cleaned = true; if (cleanup) callBlock(p, queue, cleanup, [err]); }
    return a; };
  lib.dispatch_io_create_with_io = (p, c) => { const type = Number(c.x[0]), from = channelOf(p, n(c, 1)); return newChannel(p, { type, fd: from.fd, ownFd: false, base: type === RANDOM ? from.base : 0, queue: n(c, 2), cleanup: n(c, 3) ? keepBlock(p, n(c, 3)) : null, error: from.error }); };
  lib.dispatch_io_get_descriptor = (p, c) => { const ch = channelOf(p, n(c, 0)); return ch.error || ch.closed ? -1 : ch.fd; };
  lib.dispatch_io_set_interval = lib.dispatch_io_set_high_water = lib.dispatch_io_set_low_water = (p, c) => { channelOf(p, n(c, 0)); };   // delivery pacing: the lab delivers what it has read as it reads it
  lib.dispatch_io_read = (p, c) => {
    const ch = channelOf(p, n(c, 0)), offset = Number(c.x[1]), length = c.x[2], q = n(c, 3), blk = keepBlock(p, n(c, 4));   // (Block_copy runs guest code: the registers are read first)
    if (ch.error || ch.closed) return callBlock(p, q, blk, [1, 0, ch.error || 89]);   // ECANCELED for a closed channel
    const op = { fd: ch.fd, left: length === 0xffffffffffffffffn ? Infinity : Number(length), offset: ch.type === RANDOM ? ch.base + offset : null, chunks: [] };
    op.partial = () => { const part = op.chunks.splice(0); callBlock(p, q, blk, [0, joined(p, part), 0]); };
    ch.pending++;
    submitIo(p, (pp, cc) => { const r = ioRead(op, pp, cc); if (r === BLOCKED) return BLOCKED; callBlock(pp, q, blk, [1, joined(pp, op.chunks), r.error ?? 0]); }, () => { ch.pending--; cleanupIfDone(p, ch); }, ch.ioq);
  };
  lib.dispatch_io_write = (p, c) => {
    const ch = channelOf(p, n(c, 0)), offset = Number(c.x[1]), dataArg = n(c, 2), q = n(c, 3), blk = keepBlock(p, n(c, 4));
    if (ch.error || ch.closed) return callBlock(p, q, blk, [1, dataArg, ch.error || 89]);
    const op = { fd: ch.fd, bytes: ctx.dispatchData.bytes(p, dataArg), pos: 0, offset: ch.type === RANDOM ? ch.base + offset : null };
    ch.pending++;
    submitIo(p, pp => { const r = ioWrite(op, pp); callBlock(pp, q, blk, [1, r.error ? remaining(pp, op) : 0, r.error]); }, () => { ch.pending--; cleanupIfDone(p, ch); }, ch.ioq);
  };
  lib.dispatch_io_close = (p, c) => { const ch = channelOf(p, n(c, 0)); if (ch.closed) return; ch.closed = true; cleanupIfDone(p, ch); };   // DISPATCH_IO_STOP: the lab's operations finish quickly; they are not interrupted
  lib.dispatch_io_barrier = (p, c) => { const ch = channelOf(p, n(c, 0)), blk = keepBlock(p, n(c, 1)); ch.pending++; enqueue(p, ch.ioq, { fn: blk.fn, args: [blk.copy], after: () => { ch.pending--; cleanupIfDone(p, ch); } }); };
  // every function of this module records which one runs and its caller (the guest's x30 at entry), so a stop on a bad argument names the libdispatch
  // function and the code that called it, not only the module (the work it runs is started as top-level guest calls, after the function returned)
  for (const name of Object.keys(lib)) {
    if (before.has(name) || typeof lib[name] !== 'function' || !name.includes('dispatch')) continue;
    const fn = lib[name], label = name.replace(/\$V2$/, '');
    lib[name] = (p, c) => { const prev = entry; entry = { name: label, caller: Number(c?.x?.[30] ?? 0) - 4 }; try { return fn(p, c); } finally { entry = prev; } };
  }
}
