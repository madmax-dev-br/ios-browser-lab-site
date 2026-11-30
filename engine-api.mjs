// THE engine boundary of the iOS lab page. The page talks to an engine only through this module; an engine runs in a Worker.
//
// Two engines plug in:
//   'binary'      the engine that runs the dropped app's own arm64 code (written by other fronts). Its Worker lives at ./engines/binary/worker.mjs. While that file
//                 does not exist the page says so by name when Run is pressed ("binary engine not available yet: <what is missing>") and runs nothing.
//   'source-dev'  development only: a SwiftUI program compiled from source by the existing source route (a .wasm), so the device view, input, panels and
//                 frame painting can be exercised today. It is not the dropped app and the page marks it as such everywhere.
//
// ---- the interface (what the page calls) -----------------------------------------------------------------------------------------------------------
//   engine.available()           -> { ok: boolean, missing: string[] }        whether Run can work, and what is missing if not (checked, not assumed)
//   engine.loadApp(input)        -> Promise<appInfo>                          the binary engine takes the analysed bundle ({ bundle, info }: see ios/analyze.mjs); the source-dev engine
//                                                                             takes { wasm: ArrayBuffer | url, args }. Resolves with the appInfo the page shows.
//   engine.start(deviceConfig)   -> Promise<void>                             starts the app; rejects with an Error whose message names what is missing (never a fake run)
//   engine.setDevice(deviceConfig)                                            size, scale, safe area, orientation changed
//   engine.setEnvironment(env)                                                { appearance, dynamicType, locale, region, timeZone, hour24, reduceMotion, battery, network, permissions, location }
//   engine.pointer(kind, x, y, timeStamp, extra)                              kind 'down'|'move'|'up'|'cancel', points in the screen's coordinate space (origin top-left)
//   engine.wheel(x, y, dx, dy, timeStamp)                                     pixel deltas, positive = down/right
//   engine.key(kind, key, code, modifiers, text)                              kind 'down'|'up'; key/code as KeyboardEvent; modifiers {shift, ctrl, alt, meta}; text: the typed characters
//   engine.stop()                -> Promise<void>
//   engine.on(name, fn)          -> off()                                     events below
//
// ---- events (what the engine sends) ----------------------------------------------------------------------------------------------------------------
//   'frame'        ops    one frame: { commands: [...], unsupported: string[], nextUpdate: seconds|null, width, height } — the op stream canvas-painter.mjs paints, in points
//   'log'          entry  { stream: 'stdout'|'stderr'|'oslog', level: 'debug'|'info'|'default'|'error'|'fault', subsystem?, category?, message, time (ms) }
//   'diagnostics'  d      { unsupported: [{ kind: 'symbol'|'instruction'|'syscall'|'class'|'wasi', name, where?, library?, count? }], tolerated: [...same], summary?: string, crashes?: [...] }
//   'exit'         e      { reason: 'exit'|'crash'|'stopped'|'error', code?, message?, signal?, where? }
//   'state'        s      { state: 'loading'|'starting'|'running'|'idle'|'stopped', text? }      status line of the page
//   'font'         f      a font the app registered at run time: { op: 'register', family (the lab's CSS family), names [postscript, full, family], desc (names and metrics in
//                         font units), bytes (ArrayBuffer, transferred) } or { op: 'unregister', names }: the page loads the bytes as a FontFace for the painter (app.mjs)
//   optional:      'network' {id, method, url, status, ms, size, error?}, 'images' [{ path, base: bigint|string, size, uuid, arch }], 'container' {tree...}, 'symbols' [...], 'trace' string
//
// ---- the Worker protocol (WorkerEngine) --------------------------------------------------------------------------------------------------------------
//   page -> worker   { id, op, args }   op in: loadApp start setDevice setEnvironment pointer wheel key stop available      (replied with { id, ok, value } or { id, ok: false, error })
//   worker -> page   { event, data }    the events above; the worker also answers { id } requests
//   A Worker engine is a module Worker (type: 'module'); it may import anything under its own directory. It receives files as ArrayBuffers (transferred).

export const PROTOCOL = 3;   // the page <-> Worker messages; the Worker answers `hello` with its own (worker.mjs PROTOCOL): a difference is a tab with an older copy of one of them
export class EngineUnavailable extends Error {
  constructor(engineLabel, missing, unreachable = null) {
    super(unreachable ? `could not reach ${unreachable.url}: ${unreachable.reason}` : `${engineLabel} not available yet: ${missing.join('; ')}`);
    this.name = 'EngineUnavailable'; this.missing = missing; this.unreachable = unreachable;
  }
}

/** Tiny event emitter shared by the engines. */
export class Emitter {
  #handlers = new Map();
  on(name, fn) { const set = this.#handlers.get(name) ?? new Set(); set.add(fn); this.#handlers.set(name, set); return () => set.delete(fn); }
  emit(name, data) { for (const fn of this.#handlers.get(name) ?? []) { try { fn(data); } catch (error) { console.error(`engine handler for ${name} threw`, error); } } }
}

/**
 * An engine whose code runs in a module Worker. `url` is the Worker's module URL; `label` names it in messages. `probe()` says whether the Worker's module exists
 * (a HEAD-style fetch), so an engine that is not built yet reports itself instead of failing obscurely.
 */
export class WorkerEngine extends Emitter {
  constructor({ id, label, url, kind, missingWhenAbsent = [] }) {
    super(); this.id = id; this.label = label; this.url = url; this.baseUrl = url; this.kind = kind; this.missingWhenAbsent = missingWhenAbsent;
    this.worker = null; this.pending = new Map(); this.nextId = 1;
  }
  /**
   * Reads engines/manifest.json: { "<id>": { "worker": "<path under engines/>" | null, "missing": [...] } }. An engine front sets its "worker" path when its Worker
   * module exists; until then `missing` is what Run reports. No request is made for a module that is not there (so no failed request in the console).
   */
  /**
   * A request that gets no answer ("Failed to fetch", a timeout) is not an absent file: it is tried again with backoff (`delays`, ms); if it still fails the answer is
   * { ok: false, unreachable: { url, reason }, missing: [] }, never a list of missing parts. Nothing is cached: the next call asks again.
   */
  async available({ delays = [0, 400, 1200, 3000], timeoutMs = 15000 } = {}) {
    const manifestUrl = new URL('../manifest.json', this.baseUrl).href;
    const ask = async (url, init) => {
      let last = null;
      for (const wait of delays) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
        try { return await fetch(url, { ...init, signal: controller.signal }); } catch (error) { last = controller.signal.aborted ? `no answer within ${timeoutMs / 1000} s` : error?.message ?? String(error); } finally { clearTimeout(timer); }
      }
      throw Object.assign(new Error(`${last} (${delays.length} attempts)`), { unreachableUrl: String(url) });
    };
    const rel = (url) => `engines/${new URL(url).pathname.split('/engines/').pop()}`;
    try {
      const response = await ask(manifestUrl, { cache: 'no-cache' });
      if (!response.ok) return { ok: false, unreachable: { url: 'engines/manifest.json', reason: `the server answered ${response.status}` }, missing: [] };
      let manifest; try { manifest = await response.json(); } catch (error) { return { ok: false, unreachable: { url: 'engines/manifest.json', reason: `not readable as JSON (${error.message})` }, missing: [] }; }
      const entry = manifest[this.id]; this.manifestEntry = entry ?? null;
      if (entry?.worker) {
        this.url = new URL(entry.worker, response.url).href;
        // `requires`: files (under engines/) the engine cannot run without, e.g. the synced runtime; each one the server says is absent is named, nothing else is requested
        const absent = [];
        for (const need of entry.requires ?? []) { const r = await ask(new URL(need, response.url), { method: 'HEAD', cache: 'no-cache' }); if (!r.ok) absent.push(need); }
        if (absent.length) return { ok: false, missing: absent.map((p) => `${p} (run lab-ui/tools/sync-binary-engine.sh)`) };
        return { ok: true, missing: [] };
      }
      return { ok: false, missing: entry?.missing?.length ? entry.missing : this.missingWhenAbsent };
    } catch (error) { return { ok: false, unreachable: { url: error.unreachableUrl ? rel(error.unreachableUrl) : 'engines/manifest.json', reason: error.message }, missing: [] }; }
  }
  #spawn() {
    if (this.worker) return;
    this.spawnedUrl = `${this.url}${this.urlSearch ?? ''}`; this.kept = null; this.unfit = null;
    this.worker = new Worker(this.spawnedUrl, { type: 'module', name: this.id });   // urlSearch: a dev switch such as ?disable=memory64 (page URL ?engine-query=)
    this.lastMessageAt = performance.now();   // the page's watchdog: a Worker that sends nothing for a long time while the app starts is reported, not waited for
    this.worker.onmessage = ({ data }) => {
      this.lastMessageAt = performance.now();
      if (data && data.id !== undefined && this.pending.has(data.id)) {
        const { resolve, reject } = this.pending.get(data.id); this.pending.delete(data.id);
        if (data.ok) resolve(data.value); else reject(Object.assign(new Error(data.error?.message ?? String(data.error)), { name: data.error?.name ?? 'Error', missing: data.error?.missing, workerStack: data.error?.stack ?? null, step: data.error?.step ?? null, kind: data.error?.kind, phase: data.error?.phase }));
      } else if (data?.event === 'stopflag') this.stopFlag = data.data;   // an Int32Array on a SharedArrayBuffer (the Worker is cross-origin isolated): stop() sets it
      else if (data?.event) {
        // keepworker: a run that ended with a crash or an error (the engine's, the app's, the Worker's own) leaves a Worker the next Run does not reuse
        if (data.event === 'exit' && (data.data?.reason === 'crash' || data.data?.reason === 'error')) this.unfit ??= `the previous run ended with ${data.data.reason === 'crash' ? 'a crash' : 'an error'}`;
        this.emit(data.event, data.data);
      }
    };
    this.worker.onerror = (event) => {
      this.unfit ??= 'the previous Worker threw outside every handler';
      const message = event.message || 'the engine Worker failed to load or threw';
      this.emit('exit', { reason: 'error', kind: 'worker', phase: 'engine', jsStack: event.error?.stack ?? `at ${event.filename ?? '?'}:${event.lineno ?? '?'}:${event.colno ?? '?'}`, step: 'the Worker failed to load or threw outside every handler', message: `engine Worker error: ${message}${event.filename ? ` (${event.filename}:${event.lineno})` : ''}` });
      for (const { reject } of this.pending.values()) reject(new Error(message));
      this.pending.clear();
    };
  }
  call(op, args = {}, transfer = []) {
    this.#spawn();
    return new Promise((resolve, reject) => { const id = this.nextId++; this.pending.set(id, { resolve, reject }); this.worker.postMessage({ id, op, args }, transfer); });
  }
  post(op, args = {}) { this.#spawn(); this.worker.postMessage({ op, args }); }
  loadApp(input, transfer = []) { return this.call('loadApp', input, transfer); }
  start(deviceConfig) { return this.call('start', deviceConfig); }
  setDevice(deviceConfig) { this.post('setDevice', deviceConfig); }
  setEnvironment(env) { this.post('setEnvironment', env); }
  pointer(kind, x, y, timeStamp, extra = {}) { this.post('pointer', { kind, x, y, timeStamp, origin: performance.timeOrigin, ...extra }); }   // timeStamp on the page's clock; origin lets the Worker convert it
  wheel(x, y, dx, dy, timeStamp) { this.post('wheel', { x, y, dx, dy, timeStamp, origin: performance.timeOrigin }); }
  textInput(message) { this.post('textInput', message); }   // the page's text input answering a `textinput` focus event: { id, input: 'text'|'submit'|'blur', text, selectionStart, selectionEnd }
  permissionAnswer(message) { this.post('permissionAnswer', message); }   // the person's answer to a permission prompt: { id, value, once }
  setPermission(message) { this.post('setPermission', message); }   // an edit of a stored choice while the app runs: { service, value | null }
  notificationResponse(message) { this.post('notificationResponse', message); }   // the person's response to a presented notification: { id, action, text }
  webAuthAnswer(message) { this.post('webAuthAnswer', message); }   // the person's answer to a web sign-in sheet (page/web-auth-sheet.mjs): { id, url | null (cancel) }
  shareAnswer(message) { this.post('shareAnswer', message); }   // the user's answer to a share request (page/share-requests.mjs): { id, completed }
  lifecycle(phase, settleMs = 0, source = null) { return this.call('lifecycle', { phase, settleMs, source }); }   // Home ('home': background, then the run stops) / the tab's visibility ('visibility') (page/app.mjs)
  memoryWarning() { return this.call('memoryWarning'); }
  openURL(url) { return this.call('openURL', { url }); }   // a deep link for the running app (page/app.mjs, Open link)
  webReport(message) { this.post('webReport', message); }   // a web view's navigation (page/web-views.mjs): { id, code: 'start'|'commit'|'finish'|'fail'|'title', url, title, error }
  key(kind, key, code, modifiers, text) { this.post('key', { kind, key, code, modifiers, text }); }
  /**
   * Stop: the Worker is asked to stop (a flag on a SharedArrayBuffer when the page is cross-origin isolated, and always a message the Worker answers between slices of instructions).
   * A Worker that does not answer within `graceMs` (a host function that waits for long, a runaway loop of the engine itself) is terminated; `lastStop` says which path ran.
   */
  /**
   * `keep` (the keepworker flag, off by default): a Worker that answered the stop is asked to release the run (`reset`: guest memory, process, threads, bridge, timers,
   * transports, prompts, every per-run global) and is kept for the next Run of the same app and build (beginRun). A Worker that does not answer the reset within
   * `graceMs`, refuses it, or ran a crash or an error is terminated as without the flag; `lastKeep` says why.
   */
  async stop({ graceMs = 1500, keep = false } = {}) {
    if (!this.worker) return;
    const worker = this.worker; let how = 'message', kept = false;
    try {
      if (this.stopFlag) { try { Atomics.store(this.stopFlag, 0, 1); how = 'atomics'; } catch { /* not writable: the message alone */ } }
      const answered = await Promise.race([this.call('stop').then(() => true, () => true), new Promise((resolve) => setTimeout(() => resolve(false), graceMs))]);
      if (!answered) { how = 'terminate'; this.unfit ??= 'the previous Worker did not answer Stop within the grace period and was terminated'; }
      else if (keep && !this.unfit && this.keepRun) {   // keepRun: this Worker's run was begun with the flag on (beginRun); one begun without it is not kept
        const r = await Promise.race([this.call('reset').catch((error) => ({ ok: false, why: error?.message ?? String(error) })), new Promise((resolve) => setTimeout(() => resolve({ ok: false, why: `no answer within ${graceMs} ms` }), graceMs))]);
        if (r?.ok) { kept = true; this.kept = { url: this.spawnedUrl, appKey: this.appKey ?? null, runs: this.workerRuns ?? 1, released: r.released ?? null }; }
        else this.unfit ??= `the previous Worker could not release its run (${r?.why ?? 'no answer'})`;
      }
    } finally {
      this.lastStop = how; this.stopFlag = null;
      if (!kept) { worker.terminate(); if (this.worker === worker) this.worker = null; this.freshWhy = keep ? (this.unfit ?? (this.keepRun ? 'the previous Worker was not kept' : null)) : null; this.kept = null; this.keepRun = false; }
      for (const { reject } of this.pending.values()) reject(new Error('stopped')); this.pending.clear();
    }
    if (how === 'terminate') this.emit('exit', { reason: 'stopped', message: 'Stopped: the engine Worker did not answer within the grace period and was terminated' });
  }
  /**
   * keepworker: called by the page before each Run of the binary engine with the flag on. Reuses the Worker kept by the last stop() when it is the same app (`appKey`) and the
   * same Worker URL (lab build ?b= and ?engine-query=) and nothing marked it unfit; otherwise terminates it. Returns { reused, run, why, text } ("reused (run N)" / "fresh (why)").
   */
  /** A Worker kept by stop({ keep }) when the flag has since been switched off: terminated, so the Run starts fresh as without the flag. */
  dropKept() { if (this.worker && this.kept) { this.worker.terminate(); this.worker = null; this.kept = null; } }
  beginRun({ appKey }) {
    const url = `${this.url}${this.urlSearch ?? ''}`; let why = null;
    if (this.worker) {
      const k = this.kept;
      why = !k ? 'the previous Run was not released through Stop' : this.unfit ? this.unfit : k.url !== url ? 'the lab build or the engine query changed' : !appKey || k.appKey !== appKey ? 'a different app' : null;
      if (why) { this.worker.terminate(); this.worker = null; for (const { reject } of this.pending.values()) reject(new Error('stopped')); this.pending.clear(); }
    } else why = this.freshWhy ?? 'the first Run with keepworker on';
    this.freshWhy = null; this.kept = null; this.appKey = appKey ?? null; this.keepRun = true;
    if (why) { this.workerRuns = 1; this.lastMessageAt = performance.now(); return { reused: false, run: 1, why, text: `fresh (${why})` }; }
    this.workerRuns = (this.workerRuns ?? 1) + 1; this.lastMessageAt = performance.now();   // the watchdog counts from this Run, not from the last message of the previous one
    return { reused: true, run: this.workerRuns, why: null, text: `reused (run ${this.workerRuns})` };
  }
}

/** What the binary engine needs that the page cannot find yet, by name (used while ./engines/binary/worker.mjs does not exist). */
export const BINARY_ENGINE_MISSING = Object.freeze([
  'the engine Worker (page/engines/binary/worker.mjs)',
  'the AArch64 CPU and memory (copy of the Android lab\'s src/arm64)',
  'the Mach-O / dyld loader',
  'libSystem and kernel services (HLE at the libSystem symbol boundary)',
  'the Objective-C runtime',
  'open implementations of Foundation, CoreFoundation, CoreGraphics, UIKit and QuartzCore',
  'a SwiftUI built for arm64-apple-ios with module name SwiftUI',
]);

export function createEngines(base = new URL('./engines/', import.meta.url)) {
  const binary = new WorkerEngine({ id: 'binary', label: 'binary engine', url: new URL('binary/worker.mjs', base).href, kind: 'binary', missingWhenAbsent: [...BINARY_ENGINE_MISSING] });
  const sourceDev = new WorkerEngine({ id: 'source-dev', label: 'source-built module (development only)', url: new URL('source-dev/worker.mjs', base).href, kind: 'source-dev' });
  return { binary, 'source-dev': sourceDev };
}
