// The MCP tools as the iOS lab page answers them (tools/lab-mcp.mjs lists them for the MCP client and forwards each call here; tests/lab-mcp.test.mjs checks that the
// two lists agree). Every tool goes through what the page already has, given by mcp-panel.mjs: the plugin host's read-only queries (plugins/plugin-host.mjs query: the
// same ones the extensions use, same limits), the engine's view hierarchy reader (layout-panel.mjs), the extensions' output, the Console, Network and Execution log
// stores (panels.mjs), the Controls' own panels and settings, the simctl interpreter of the Terminal (simctl.mjs), and the engine's pointer / wheel / text input as the
// device view sends them. A tool the page cannot serve is not in the list; one that needs something missing at the time of the call (no app running, no frame yet, no
// text field focused, a query the engine in use does not have) fails with that reason. Nothing is synthesized. Results are MCP content: text (JSON, compact) and images
// (base64). DOM-free except Blob reading; no process.*.
import { blockValue, outputsOf } from '../plugins/plugin-host.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createUiDiffTracker, matchesElementSelector } from './mcp-ui-diff.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { harDocumentFromNetlog } from '../lib/har-replay.js?b=62b807821defaf0b886e7c499cf960196387a647';

export const MAX_TEXT_CHARS = 400_000;
/** The names the bridge must list, in the same order (tools/lab-mcp.mjs TOOLS). */
export const MCP_TOOL_NAMES = Object.freeze(['lab_status', 'wait_frame', 'wait_ready', 'screenshot', 'layout_bounds', 'ui_tree', 'ui_diff', 'view_tree', 'view_controllers', 'view_models', 'inspect', 'field', 'statics', 'static_field',
  'methods', 'invoke_method', 'classes', 'instances', 'referrers', 'plugins', 'get_plugin', 'save_plugin', 'click_plugin_button', 'console', 'network', 'execution_log', 'events', 'export_har', 'set_har_replay', 'har_replay_status', 'diagnostics', 'set_mock', 'remove_mock',
  'list_mocks', 'set_block', 'remove_block', 'list_blocks', 'host_redirects', 'export_config', 'import_config', 'device', 'tap', 'type', 'swipe', 'scroll', 'scroll_info', 'scroll_to', 'steps', 'record_screen', 'apps', 'install_app', 'relaunch', 'reload', 'simctl',
  'code_search', 'code_decompile', 'code_disassemble', 'code_class_info', 'code_files', 'code_read_file', 'code_edit_file', 'code_revert_file', 'code_edit_method',
  'debug_attach', 'debug_detach', 'debug_set_breakpoint', 'debug_remove_breakpoint', 'debug_breakpoints', 'debug_pause', 'debug_continue', 'debug_step', 'debug_run_to', 'debug_threads', 'debug_stack', 'debug_locals', 'debug_evaluate', 'debug_set_local', 'debug_wait']);
export const CONFIG_PARTS = Object.freeze(['settings', 'permissions', 'mocks', 'blockedCalls', 'plugins']);
const CONSOLE_LEVELS = ['stdout', 'debug', 'info', 'default', 'error', 'fault'];   // the Console panel's order (panels.mjs): stdout lowest, stderr counts as error

const text = (value) => {
  const body = typeof value === 'string' ? value : JSON.stringify(value);
  return { type: 'text', text: body.length > MAX_TEXT_CHARS ? `${body.slice(0, MAX_TEXT_CHARS)}\n… (truncated: ${body.length - MAX_TEXT_CHARS} more characters; ask for less, for example max_nodes or limit)` : body };
};
/** A Blob -> base64 (chunked, so a large image does not overflow the call stack). */
export async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(binary);
}
const image = async (shot) => ({ type: 'image', data: typeof shot?.base64 === 'string' ? shot.base64 : await blobToBase64(shot.blob), mimeType: shot.type ?? shot.blob?.type ?? 'image/png' });
const IMAGE_FORMATS = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', webp: 'image/webp' };
const bounded = (value, fallback, min, max) => { const n = Number(value); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback; };
const fail = (message, code = 'bad-args') => Object.assign(new Error(message), { code });
/** Without what says nothing: null, undefined, false and empty lists. */
const compact = (value) => JSON.parse(JSON.stringify(value, (key, item) => (item === null || item === false || (Array.isArray(item) && !item.length) ? undefined : item)));
const NO_APP = 'No app is running: open one first (apps with action "open", install_app, or simctl launch booted <bundle id>).';

/** The level of a Console entry on the CONSOLE_LEVELS scale. */
export const consoleLevel = (entry) => (entry.stream === 'stdout' ? 'stdout' : entry.stream === 'stderr' ? 'error' : CONSOLE_LEVELS.includes(entry.level) ? entry.level : 'default');

/**
 * What the page gives (mcp-panel.mjs builds it from the page's own objects; a missing part makes its tools fail by name):
 *   status() -> what the page knows now (app, engine, run, device);   run() -> { running, busy, frame (the frame on screen or null), frames (count of this run), ended (why the run ended, or null) }
 *   query(method, args): the plugin host's page-level query;   viewTree(): the engine's UIKit view hierarchy ({ windows, scan, truncated });   rendered(maxNodes): the hierarchy of the frame on screen
 *   plugins(), pluginStore { list, save }, clickButton(id, button);   console() / network() / trace(): the stores' entries;   diagnostics(): the summary text
 *   mocks { upsert, remove, list }, blocks { add, remove, list }, hostRedirects(rules | null), config { export(parts), import(document, { allowPlugins }) }, device(set | null)
 *   input { tap(x, y), swipe(from, to, ms), wheel(x, y, dx, dy), type({ value, submit }) -> what was sent }
 *   apps { list(), open(id), close(), remove(id), install(file, { open }) }, relaunch(), simctl(line, { choose }) -> { code, stdout, stderr, download }
 */
export function createMcpTools({ status = () => ({}), run = () => ({ running: false, busy: false, frame: null, frames: 0, ended: null }), query, viewTree = null, rendered = null, plugins = () => [], pluginStore = null, clickButton = null,
  console: consoleEntries = () => [], network = () => [], trace = () => [], diagnostics = null, mocks = null, blocks = null, hostRedirects = null, harReplay = null, recordScreen = null, config = null, device = null, input = null, apps = null, relaunch = null, simctl = null,
  onFrame = null, onDebugEvent = null, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = () => Date.now() }) {
  const uiTracker = createUiDiffTracker();
  const eventHistory = [], seenNetEvents = new Set(), seenLogEvents = new Set(), seenTraceLen = { count: 0 };
  let eventSeq = 0;
  const pushEvent = (kind, data) => {
    eventSeq++;
    eventHistory.push({ seq: eventSeq, at: now(), kind, ...data });
    if (eventHistory.length > 500) eventHistory.splice(0, eventHistory.length - 500);
  };
  const syncEvents = () => {
    for (const entry of consoleEntries()) {
      const lvl = consoleLevel(entry);
      if (lvl !== 'error' && lvl !== 'fault') continue;
      const key = `${entry.epoch ?? entry.time ?? 0}:${entry.stream}:${entry.subsystem ?? ''}:${entry.message ?? ''}`;
      if (seenLogEvents.has(key)) continue;
      seenLogEvents.add(key);
      pushEvent('console', { level: lvl, stream: entry.stream, ...(entry.subsystem ? { subsystem: entry.subsystem } : {}), message: String(entry.message ?? '').slice(0, 400) });
    }
    for (const entry of network()) {
      const isFailure = !!entry.error || (Number.isInteger(entry.status) && entry.status >= 400);
      if (!isFailure) continue;
      const key = `${entry.run ?? 0}:${entry.id ?? ''}:${entry.status ?? ''}:${entry.error ?? ''}`;
      if (seenNetEvents.has(key)) continue;
      seenNetEvents.add(key);
      pushEvent('network', { method: entry.method ?? null, url: entry.url ?? null, status: entry.status ?? null, ...(entry.error ? { error: entry.error } : {}), ...(entry.note ? { note: entry.note } : {}) });
    }
    const tr = trace();
    if (tr.length < seenTraceLen.count) seenTraceLen.count = 0;
    for (let i = seenTraceLen.count; i < tr.length; i++) {
      const line = String(tr[i] ?? '');
      if (/(?:FAILED|exit:|REFUSED|error|exception|HAR replay|Network condition)/i.test(line)) pushEvent('trace', { line: line.slice(0, 400) });
    }
    seenTraceLen.count = tr.length;
    if (seenNetEvents.size > 4000) seenNetEvents.clear();
    if (seenLogEvents.size > 4000) seenLogEvents.clear();
  };
  const needApp = () => { const r = run(); if (!r.running) throw fail(r.busy ? 'An app is still opening: wait_frame waits for its first frame.' : NO_APP, 'no-app'); return r; };
  const needFrame = () => { const r = run(); if (!r.frame) throw fail(r.running ? 'The running app has not drawn a frame yet: wait_frame waits for one.' : r.busy ? 'An app is still opening: wait_frame waits for its first frame.' : `${NO_APP} The home screen is the page's own and is not an app frame.`, r.running || r.busy ? 'no-frame' : 'no-app'); return r; };
  /** The entries of a store with a cursor: each entry gets a number the first time it is seen (the stores keep none); a network entry that is updated keeps its number. */
  const numbered = (() => {
    const seen = new WeakMap(), keyed = new Map(); let seq = 0;
    return (entries, keyOf = null) => entries.map((entry) => {
      const key = keyOf?.(entry) ?? null; let n = key !== null ? keyed.get(key) : seen.get(entry);
      if (n === undefined) { n = ++seq; if (key !== null) { keyed.set(key, n); if (keyed.size > 4000) keyed.delete(keyed.keys().next().value); } else seen.set(entry, n); }
      return { seq: n, entry };
    });
  })();
  const wallOf = (entry) => (Number.isFinite(entry.epoch) ? entry.epoch : Number.isFinite(entry.wall) ? entry.wall : Number.isFinite(entry.time) && typeof performance !== 'undefined' ? performance.timeOrigin + entry.time : null);
  /** The window of entries a call wants: after a cursor (since), from a moment (from_time: ISO or epoch ms) or the last N seconds. */
  function windowOf(args) {
    const since = Number.isFinite(Number(args.since)) ? Number(args.since) : null;
    const fromTime = args.from_time !== undefined ? (Number.isFinite(Number(args.from_time)) ? Number(args.from_time) : Date.parse(String(args.from_time))) : Number.isFinite(Number(args.last_seconds)) ? Date.now() - Number(args.last_seconds) * 1000 : null;
    if (args.from_time !== undefined && !Number.isFinite(fromTime)) throw fail(`invalid from_time: ${args.from_time} (use ISO 8601 or milliseconds since 1970).`);
    return ({ seq, entry }) => (since === null || seq > since) && (fromTime === null || wallOf(entry) === null || wallOf(entry) >= fromTime);
  }
  const elementsNow = async () => { needFrame(); return query('layoutBounds', {}); };
  /** The element a call names: by short ref (from ui_tree), layout_bounds key, or the first whose text (or accessibility label) contains `text`. */
  async function findElement(args) {
    const elements = await elementsNow();
    if (args.ref) {
      const key = uiTracker.resolve(String(args.ref));
      const hit = key ? elements.find((item) => item.key === key) : null;
      if (!hit) throw fail(`Unknown or stale ref "${args.ref}" (call ui_tree to refresh refs).`, 'not-found');
      return hit;
    }
    if (args.element_key) { const hit = elements.find((item) => item.key === String(args.element_key)); if (!hit) throw fail(`No element with key "${args.element_key}" on screen (layout_bounds lists them; keys change when the screen does).`, 'not-found'); return hit; }
    const wanted = String(args.text).toLowerCase(), has = (item, test) => [...(item.texts ?? []), ...(item.contentDescriptions ?? [])].some((value) => test(String(value).toLowerCase()));
    const hit = elements.find((item) => has(item, (value) => value === wanted)) ?? elements.find((item) => has(item, (value) => value.includes(wanted)));
    if (!hit) throw fail(`No element on screen with the text "${args.text}" (layout_bounds lists the texts on screen).`, 'not-found');
    return hit;
  }
  /** The point a tap / swipe / scroll names: x and y in points of the screen, or the centre of an element. */
  async function pointOf(args, { required = true } = {}) {
    if (Number.isFinite(args.x) && Number.isFinite(args.y)) return { x: args.x, y: args.y };
    if (args.ref || args.element_key || args.text) { const element = await findElement(args), b = element.bounds; return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, element: { key: element.key, texts: element.texts, bounds: b } }; }
    if (required) throw fail('Give a target: ref (from ui_tree), text (a visible text), element_key (from layout_bounds) or x and y (points of the screen).');
    return null;
  }
  const shotQueryArgs = (args, target = {}) => {
    const out = { ...target, maxWidth: bounded(args.max_width, 1080, 16, 4096) };
    if (args.format !== undefined) {
      const mime = IMAGE_FORMATS[String(args.format).toLowerCase()];
      if (!mime) throw fail(`Unknown screenshot format: ${args.format} (use png, jpeg or webp).`);
      out.type = mime;
    }
    if (args.quality !== undefined) {
      const q = Number(args.quality);
      if (!Number.isFinite(q) || q <= 0) throw fail('quality must be a positive number (0.1-1.0 or 10-100).');
      out.quality = q;
    }
    return out;
  };
  const waitSignal = (ms) => (typeof onFrame === 'function'
    ? new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); off(); resolve(); };
      const off = onFrame(finish);
      const timer = setTimeout(finish, Math.max(1, ms));
    })
    : sleep(ms));
  async function waitUntilFrame({ after = null, timeoutMs = 15000, settleMs = 0 } = {}) {
    const until = now() + timeoutMs;
    const got = (r) => !!r.frame && (after === null || r.frames > after);
    let r = run();
    while (!got(r) && now() < until && (r.running || r.busy)) {
      await waitSignal(onFrame ? until - now() : 100);
      r = run();
    }
    if (got(r) && settleMs > 0) {
      const tracked = typeof r.sentInputSeq === 'number';
      const settleDeadline = tracked ? Math.min(until, now() + Math.min(settleMs, 20)) : until;
      let last = r.frames, lastAt = now();
      while (now() < until && (r.running || r.busy)) {
        if (tracked) {
          if (r.guestIdle && !r.animating && now() - lastAt >= Math.min(settleMs, 4)) break;
          if (now() >= settleDeadline) break;
          const remain = settleDeadline - now();
          if (remain <= 0) break;
          await waitSignal(onFrame ? remain : 15);
        } else {
          const remainQuiet = settleMs - (now() - lastAt);
          if (remainQuiet <= 0) break;
          await waitSignal(onFrame ? Math.min(remainQuiet, until - now()) : 50);
        }
        r = run();
        if (r.frames !== last) { last = r.frames; lastAt = now(); }
      }
    }
    return r;
  }
  async function afterLaunch(payload, args, defaultTimeoutMs = 30000) {
    if (!args.wait_frame && !args.screenshot) return [text(payload)];
    const timeoutMs = bounded(args.timeout_ms, defaultTimeoutMs, 0, 300000);
    const settleMs = bounded(args.settle_ms, 0, 0, 10000);
    const r = await waitUntilFrame({ after: null, timeoutMs, settleMs });
    const ready = !!r.frame, frame = r.frame;
    const merged = compact({
      ...payload,
      ready,
      frames: r.frames,
      running: r.running,
      ...(frame ? { width: frame.width, height: frame.height } : {}),
      ...(ready ? {} : { waitingFor: r.running ? 'the first frame of the app' : r.busy ? 'the app to finish opening' : null, ended: !r.running && !r.busy ? (r.ended ?? 'no app is running') : undefined }),
    });
    const content = [text(merged)];
    if (args.screenshot && frame) {
      const shot = await query('screenshot', shotQueryArgs(args));
      content.unshift(await image(shot));
    }
    return content;
  }
  /** After an input: waits until no new frame came for settle_ms (default 120 ms, at most wait_ms), then says how many frames the input produced and, when asked, shows the screen. */
  async function afterInput(result, before, args) {
    const wait = bounded(args.wait_ms, 1500, 0, 20000), settle = bounded(args.settle_ms, 120, 0, 10000);
    const startAt = now(), until = startAt + wait;
    let r = run(), last = r.frames, lastAt = startAt;
    if (typeof r.sentInputSeq === 'number' && wait > 0) {
      const targetSeq = r.sentInputSeq;
      const phase1Until = args.wait_ms !== undefined ? until : Math.min(until, startAt + settle);
      // Phase 1: wait for the guest to consume the input and become idle after its response frame (or immediately if non-animating).
      while (now() < phase1Until) {
        r = run();
        if (!r.running) break;
        if (r.frames !== last) { last = r.frames; lastAt = now(); }
        if (r.settledInputSeq >= targetSeq && r.guestIdle && ((r.framedInputSeq ?? 0) >= targetSeq || !r.animating)) break;
        await waitSignal(onFrame ? Math.min(40, phase1Until - now()) : 15);
      }
      // Phase 2: micro-settle when idle; bounded cap on continuous passive animations so animations never stall input completion.
      if (settle > 0 && now() < phase1Until) {
        const phase1End = now();
        const animDeadline = Math.min(phase1Until, phase1End + Math.min(settle, 16));
        while (now() < phase1Until) {
          r = run();
          if (!r.running) break;
          if (r.frames !== last) { last = r.frames; lastAt = now(); }
          if (r.settledInputSeq >= targetSeq && r.guestIdle && !r.animating) {
            const quietNeed = args.settle_ms === undefined ? Math.min(settle, 4) : Math.min(settle, 8);
            const remainQuiet = quietNeed - (now() - lastAt);
            if (remainQuiet <= 0) break;
            await waitSignal(onFrame ? Math.min(remainQuiet, phase1Until - now()) : 8);
          } else {
            const remainAnim = animDeadline - now();
            if (remainAnim <= 0) break;
            await waitSignal(onFrame ? Math.min(remainAnim, phase1Until - now()) : 16);
          }
        }
      }
    } else {
      while (now() < until) {
        const remainQuiet = settle - (now() - lastAt);
        if (remainQuiet <= 0) break;
        await waitSignal(onFrame ? Math.min(remainQuiet, until - now()) : 50);
        r = run();
        if (!r.running) break;
        if (r.frames !== last) { last = r.frames; lastAt = now(); }
      }
    }
    const after = run();
    let uiDiffOut = undefined;
    if (args.diff === true && after.frame) {
      const els = await query('layoutBounds', {}).catch(() => null);
      if (Array.isArray(els)) {
        const diff = uiTracker.diff(els);
        uiDiffOut = diff.hasBaseline ? { summary: diff.summary, lines: diff.lines } : { indexed: diff.added, summary: diff.summary };
      }
    }
    const content = [text(compact({ ...result, framesAfter: Math.max(0, after.frames - before), running: after.running, ...(uiDiffOut ? { uiDiff: uiDiffOut } : {}), ...(after.running ? {} : { ended: after.ended ?? 'the app is not running any more' }) }))];
    if (args.screenshot && after.frame) { const shot = await query('screenshot', shotQueryArgs(args)); content.unshift(await image(shot)); }
    return content;
  }
  /** instances / referrers: the engine's short pages, walked until `limit` items or the end (as lab.instances does). */
  async function paged(method, args, limit) {
    const items = []; let after = 0, scanned = 0, done = false;
    for (let page = 0; page < 100 && items.length < limit && !done; page++) {
      const result = await query(method, { ...args, limit: limit - items.length, after });
      items.push(...(result?.items ?? [])); scanned += result?.scanned ?? 0;
      if (result?.next === null || result?.next === undefined) done = true; else after = result.next;
    }
    return { items, scanned, done };
  }
  const vm = async (method, args) => { needApp(); return [text(await query(method, args))]; };

  const tools = {
    async lab_status() {
      const now = status();   // app and running are always said, also when there is none
      return [text({ app: null, running: false, ...compact({ ...now, screen: await query('screen', {}), plugins: plugins().map((plugin) => ({ id: plugin.id, name: plugin.name, status: plugin.status, reason: plugin.reason || undefined, errors: plugin.errorCount || undefined })) }) })];
    },
    /** Waits for a frame of the running app: the first one, or one newer than `after` (the frame count of an earlier answer). Says why when none came. */
    async wait_frame(args) {
      const timeoutMs = bounded(args.timeout_ms, 15000, 0, 300000), after = Number.isFinite(Number(args.after)) ? Number(args.after) : null, settleMs = bounded(args.settle_ms, 0, 0, 10000);
      const r = await waitUntilFrame({ after, timeoutMs, settleMs });
      const ready = !!r.frame && (after === null || r.frames > after), frame = r.frame;
      const content = [text(compact({ ready, frames: r.frames, running: r.running, ...(frame ? { width: frame.width, height: frame.height } : {}),
        ...(ready ? {} : { waitingFor: r.running ? (after === null ? 'the first frame of the app' : `a frame newer than ${after} (the screen did not change)`) : r.busy ? 'the app to finish opening' : null, ended: !r.running && !r.busy ? (r.ended ?? 'no app is running') : undefined }) }))];
      if (ready && args.screenshot && frame) {
        const shot = await query('screenshot', shotQueryArgs(args));
        content.unshift(await image(shot));
      }
      return content;
    },
    async wait_ready(args) {
      const timeoutMs = bounded(args.timeout_ms, 15000, 100, 300000);
      const until = now() + timeoutMs;
      for (;;) {
        const screen = await query('screen', {});
        if (screen?.ready?.ready) return [text(compact({ ready: true, screen }))];
        if (now() >= until) throw fail(`The screen did not become ready within ${timeoutMs} ms.`, 'timeout');
        await waitSignal(onFrame ? Math.min(250, until - now()) : 100);
      }
    },
    async screenshot(args) {
      if (args.wait_frame) await waitUntilFrame({ after: null, timeoutMs: bounded(args.timeout_ms, 15000, 0, 300000), settleMs: bounded(args.settle_ms, 0, 0, 10000) });
      const r = needFrame();
      const target = args.bounds ? { bounds: args.bounds } : args.ref || args.element_key || args.text ? { key: (await findElement(args)).key } : {};
      const shot = await query('screenshot', shotQueryArgs(args, target));
      return [await image(shot), text(compact({ width: shot.width, height: shot.height, screen: { width: r.frame.width, height: r.frame.height, unit: 'points' }, frames: r.frames, ...(shot.element ? { element: { key: shot.element.key, bounds: shot.element.bounds, texts: shot.element.texts } } : {}) }))];
    },
    async layout_bounds() {
      const elements = await elementsNow(), r = run();
      return [text({ screen: { width: r.frame.width, height: r.frame.height, unit: 'points' }, frames: r.frames, elements: elements.map((item) => compact({ key: item.key, kind: item.kind, name: item.name, bounds: item.bounds, texts: item.texts, testTag: item.testTag, contentDescriptions: item.contentDescriptions, type: item.type })) })];
    },
    async ui_tree(args) {
      const elements = await elementsNow(), r = run();
      const hasFilter = args.text !== undefined || args.exact_text !== undefined || args.test_tag !== undefined || args.role !== undefined || args.clickable !== undefined || args.scrollable !== undefined || args.editable !== undefined;
      const filter = hasFilter ? { text: args.text, exact_text: args.exact_text, test_tag: args.test_tag, role: args.role, clickable: args.clickable, scrollable: args.scrollable, editable: args.editable } : null;
      const snap = uiTracker.snapshot(elements, { includeBounds: args.include_bounds === true, filter, limit: bounded(args.limit, 200, 1, 1000) });
      return [text({ screen: { width: r.frame.width, height: r.frame.height, unit: 'points' }, frames: r.frames, ...snap })];
    },
    async ui_diff(args) {
      const elements = await elementsNow(), r = run();
      const diff = uiTracker.diff(elements, { includeBounds: args.include_bounds === true, maxLines: bounded(args.max_lines, 80, 1, 500) });
      return [text({ frames: r.frames, ...diff })];
    },
    /** The UIKit view hierarchy the engine reads from the app's memory, and the hierarchy of the frame on screen (what a SwiftUI-lifecycle app has instead of UIKit views). */
    async view_tree(args) {
      const r = needApp(); if (typeof viewTree !== 'function') throw fail('The view hierarchy is not available on this page.', 'unsupported');
      let tree; try { tree = await viewTree(); } catch (error) { throw fail(`The view hierarchy could not be read: ${error?.message ?? error}`, error?.code ?? 'failed'); }
      const drawn = r.frame && typeof rendered === 'function' ? await rendered(bounded(args.max_nodes, 800, 1, 4000)) : null;
      return [text({ windows: tree.windows ?? [], scan: tree.scan, truncated: !!tree.truncated,
        ...((tree.windows ?? []).length ? {} : { note: 'No UIWindow in the app\'s memory: an app with the SwiftUI lifecycle is drawn by the lab\'s SwiftUI host and has no UIKit views. "rendered" is the hierarchy of the frame on screen.' }),
        rendered: drawn ?? [], ...(drawn ? {} : { renderedNote: 'The app has not drawn a frame yet.' }) })];
    },
    async view_controllers() { needApp(); return [text({ top: await query('activity', {}), controllers: await query('fragments', {}) })]; },
    async view_models() { return vm('viewModels', {}); },
    async inspect(args) { if (!args.handle) throw fail('handle is required (from view_models, view_controllers, instances or field).'); return vm('inspect', { handle: String(args.handle), options: { depth: bounded(args.depth, 2, 0, 6) } }); },
    async field(args) { if (!args.handle) throw fail('handle is required (from view_models, view_controllers, instances or field).'); return vm('field', { handle: String(args.handle), path: Array.isArray(args.path) ? args.path.map(String) : String(args.path ?? ''), options: { depth: bounded(args.depth, 1, 0, 6) } }); },
    async statics(args) { return vm('statics', { className: String(args.class_name ?? '') }); },
    async static_field(args) { return vm('staticField', { className: String(args.class_name ?? ''), path: Array.isArray(args.path) ? args.path.map(String) : String(args.path ?? '') }); },
    async methods(args) { return vm('methods', { ...(args.class_name ? { className: String(args.class_name) } : { handle: String(args.handle ?? '') }), match: args.match === undefined ? undefined : String(args.match) }); },
    async invoke_method(args) {
      needApp();
      if (!args.method) throw fail('method is required.');
      const res = await query('invoke', {
        ...(args.handle ? { handle: String(args.handle) } : { className: String(args.class_name ?? '') }),
        method: String(args.method),
        ...(args.signature ? { signature: String(args.signature) } : {}),
        args: Array.isArray(args.args) ? args.args : [],
      });
      return [text(res)];
    },
    async classes(args) { return vm('classes', { match: String(args.match ?? ''), limit: bounded(args.limit, 100, 1, 500) }); },
    async instances(args) { needApp(); return [text(await paged('instances', { className: String(args.class_name ?? ''), subclasses: true }, bounded(args.limit, 20, 1, 500)))]; },
    async referrers(args) { needApp(); return [text(await paged('referrers', { handle: String(args.handle ?? '') }, 50))]; },

    // ---- extensions (the code keeps "plugin", as the page does) ----
    async plugins(args) {
      const wanted = args.id ? String(args.id) : null, withImages = args.include_images !== false, out = [], images = [];
      for (const plugin of plugins()) {
        if (wanted && plugin.id !== wanted && plugin.name !== wanted) continue;
        const list = [];
        for (const block of plugin.output?.blocks ?? []) {
          if (block.kind === 'image') { list.push({ id: block.id, kind: 'image', caption: block.caption || undefined }); if (withImages && block.blob) images.push({ plugin: plugin.name, block }); continue; }
          const value = blockValue(block);   // the same conversion as the click answer's outputs and window.iosLabPlugins.outputs
          if (block.kind === 'kv') list.push({ id: block.id, kind: 'kv', entries: value });
          else if (block.kind === 'table') list.push({ id: block.id, kind: 'table', rows: value });
          else if (block.kind === 'json') list.push({ id: block.id, kind: 'json', value });
          else list.push({ id: block.id, kind: block.kind, text: value });
        }
        out.push({ id: plugin.id, name: plugin.name, status: plugin.status, reason: plugin.reason || undefined, badge: plugin.output?.badge || undefined, outputs: outputsOf(plugin.output), blocks: list,
          ...(plugin.buttons?.length ? { buttons: plugin.buttons.map((button) => ({ id: button.id, label: button.label, icon: button.icon || undefined, title: button.title || undefined, placement: button.placement, disabled: button.disabled || undefined, busy: button.busy || undefined })) } : {}),
          errors: (plugin.errors ?? []).slice(-5).map((error) => `${error.phase}: ${error.message}`), console: (plugin.console ?? []).slice(-20).map((line) => `${line.level}: ${line.text}`) });
      }
      if (wanted && !out.length) throw fail(`Extension "${wanted}" not found (lab_status lists the extensions).`, 'not-found');
      const content = [text(out)];
      for (const { plugin, block } of images.slice(0, 8)) { content.push(await image({ blob: block.blob, type: block.blob.type })); content.push(text(`↑ image from extension ${plugin}${block.caption ? `: ${block.caption}` : ''}`)); }
      return content;
    },
    /** One extension with its code (the `plugins` tool lists them without it), by id or name. */
    async get_plugin(args) {
      if (!pluginStore?.list) throw fail('Extensions cannot be read on this page.', 'unsupported');
      const wanted = String(args.plugin ?? ''), stored = pluginStore.list(), plugin = stored.find((item) => item.id === wanted) ?? stored.find((item) => item.name === wanted);
      if (!plugin) throw fail(`Extension "${wanted}" not found (plugins lists them: ${stored.map((item) => item.name).join(', ') || 'none'}).`, 'not-found');
      const live = plugins().find((item) => item.id === plugin.id);
      return [text({ id: plugin.id, name: plugin.name, enabled: plugin.enabled, bundleFilter: plugin.packageFilter, status: live?.status ?? null, reason: live?.reason || undefined,
        errors: (live?.errors ?? []).slice(-5).map((error) => `${error.phase}: ${error.message}`), codeChars: plugin.code.length, code: plugin.code })];
    },
    /**
     * Creates an extension (no `plugin`) or edits one (`plugin`: id or name). `code` replaces the whole code; `edits` ([{ old_text, new_text }]) changes parts of it, each old_text
     * found exactly once, applied in order (all or nothing). The extension then runs like one saved in the dialog; the answer waits up to wait_ms for it to start or fail.
     */
    async save_plugin(args) {
      if (!pluginStore?.save) throw fail('Extensions cannot be changed on this page.', 'unsupported');
      const stored = pluginStore.list(), wanted = args.plugin === undefined || args.plugin === null || args.plugin === '' ? null : String(args.plugin);
      const current = wanted === null ? null : stored.find((item) => item.id === wanted) ?? stored.find((item) => item.name === wanted);
      if (wanted !== null && !current) throw fail(`Extension "${wanted}" not found: leave "plugin" out to create one (plugins lists them: ${stored.map((item) => item.name).join(', ') || 'none'}).`, 'not-found');
      if (args.code !== undefined && args.edits !== undefined) throw fail('Pass code (the whole code) or edits (parts of it), not both.');
      let code = args.code === undefined ? undefined : String(args.code);
      if (args.edits !== undefined) {
        if (!current) throw fail('edits change an existing extension: pass "plugin", or pass "code" to create one.');
        if (!Array.isArray(args.edits) || !args.edits.length || args.edits.length > 50) throw fail('edits is a list of 1 to 50 { old_text, new_text }.');
        code = current.code;
        args.edits.forEach((edit, index) => {
          const from = String(edit?.old_text ?? ''), to = String(edit?.new_text ?? ''); if (!from) throw fail(`edits[${index}]: old_text is empty.`);
          const first = code.indexOf(from); if (first < 0) throw fail(`edits[${index}]: old_text was not found in the code (get_plugin returns the current code). Nothing was changed.`);
          if (code.indexOf(from, first + 1) >= 0) throw fail(`edits[${index}]: old_text appears more than once: include more of the surrounding code. Nothing was changed.`);
          code = code.slice(0, first) + to + code.slice(first + from.length);
        });
      }
      if (!current && code === undefined) throw fail('A new extension needs "code".');
      if (!current && !String(args.name ?? '').trim()) throw fail('A new extension needs "name".');
      const spec = { ...(current ? { id: current.id } : {}), ...(args.name !== undefined ? { name: String(args.name) } : {}), ...(code !== undefined ? { code } : {}),
        ...(args.enabled !== undefined ? { enabled: args.enabled === true } : {}), ...(args.bundle_filter !== undefined ? { packageFilter: String(args.bundle_filter) } : {}) };
      let saved; try { saved = pluginStore.save(spec); } catch (error) { throw fail(error?.message ?? String(error)); }
      const id = saved.plugin.id, wait = bounded(args.wait_ms, 2000, 0, 30000), live = () => plugins().find((item) => item.id === id);
      if (saved.plugin.enabled) for (const until = now() + wait; now() < until && !['rodando', 'erro'].includes(live()?.status);) await sleep(50);
      if (saved.plugin.enabled && live()?.status === 'rodando') await sleep(Math.min(150, wait));   // the top-level code of an extension that throws at once reports right after it starts
      const after = live();
      return [text({ id, name: saved.plugin.name, created: saved.created, enabled: saved.plugin.enabled, bundleFilter: saved.plugin.packageFilter, codeChars: saved.plugin.code.length,
        status: after?.status ?? null, reason: after?.reason || undefined, errors: (after?.errors ?? []).slice(-5).map((error) => `${error.phase}: ${error.message}`),
        buttons: (after?.buttons ?? []).map((button) => button.id) })];
    },
    /** A click on an extension's button (lab.button), as the user's: the extension's handler runs; the answer comes when it finished, with what it wrote (blocks, errors). */
    async click_plugin_button(args) {
      if (typeof clickButton !== 'function') throw fail('Extension buttons are not available on this page.', 'unsupported');
      const wanted = String(args.plugin ?? ''), plugin = plugins().find((item) => item.id === wanted) ?? plugins().find((item) => item.name === wanted);
      if (!plugin) throw fail(`Extension "${wanted}" not found (lab_status lists the extensions).`, 'not-found');
      const key = String(args.button ?? ''), button = (plugin.buttons ?? []).find((item) => item.id === key) ?? (plugin.buttons ?? []).find((item) => item.label === key);
      if (!button) throw fail(`Extension ${plugin.name} has no button "${key}" (plugins lists the buttons: ${(plugin.buttons ?? []).map((item) => item.id).join(', ') || 'none'}).`, 'not-found');
      const errorsBefore = plugin.errorCount ?? 0, wait = bounded(args.wait_ms, 10000, 0, 60000);
      const result = await Promise.race([clickButton(plugin.id, button.id), sleep(wait).then(() => ({ ok: null, reason: 'still-running' }))]);
      const after = plugins().find((item) => item.id === plugin.id) ?? plugin, fresh = Math.min(5, Math.max(0, (after.errorCount ?? 0) - errorsBefore));
      return [text({ plugin: plugin.name, button: button.id, ...result, newErrors: fresh ? (after.errors ?? []).slice(-fresh).map((error) => `${error.phase}: ${error.message}`) : [] })];
    },

    // ---- the Console, the Network log, the Execution log and the diagnostics summary ----
    async console(args) {
      const min = args.level === undefined ? 0 : CONSOLE_LEVELS.indexOf(String(args.level).toLowerCase()); if (min < 0) throw fail(`level is one of ${CONSOLE_LEVELS.join(', ')} (the lowest level to return).`);
      const stream = args.stream === undefined ? null : String(args.stream); if (stream !== null && !['stdout', 'stderr', 'oslog'].includes(stream)) throw fail('stream is stdout, stderr or oslog.');
      const needle = args.contains ? String(args.contains).toLowerCase() : null, limit = bounded(args.limit, 200, 1, 5000), wait = bounded(args.wait_ms, 0, 0, 30000), inWindow = windowOf(args);
      const all = () => numbered(consoleEntries());
      if (args.start === 'now') { const rows = all(); return [text('Following from now on: pass since with the next below in the following calls.'), text({ next: rows.length ? rows.at(-1).seq : 0, count: 0 })]; }
      const pick = () => all().filter((row) => inWindow(row) && CONSOLE_LEVELS.indexOf(consoleLevel(row.entry)) >= min && (!stream || row.entry.stream === stream) && (!needle || `${row.entry.subsystem ?? ''} ${row.entry.category ?? ''} ${row.entry.message}`.toLowerCase().includes(needle)));
      let rows = pick(); for (const until = now() + wait; !rows.length && now() < until;) { await sleep(200); rows = pick(); }
      rows = rows.slice(-limit);
      const every = all(), next = every.length ? every.at(-1).seq : Number.isFinite(Number(args.since)) ? Number(args.since) : 0;
      const lines = rows.map(({ entry }) => { const wall = wallOf(entry); return `${wall === null ? '' : `${new Date(wall).toISOString().slice(11, 23)} `}${entry.stream === 'oslog' ? `[${entry.subsystem ?? 'app'}${entry.category ? `:${entry.category}` : ''}] ${consoleLevel(entry)}` : entry.stream}: ${entry.message}`; });
      return [text(lines.length ? lines.join('\n') : `No ${Number.isFinite(Number(args.since)) ? 'new ' : ''}lines${needle || min > 0 || stream ? ' with that filter' : ''}. The Console holds what the app wrote to stdout, stderr and os_log since the page opened.`), text({ next, count: rows.length })];
    },
    async network(args) {
      const needle = args.contains ? String(args.contains).toLowerCase() : null, limit = bounded(args.limit, 50, 1, 500), withBody = args.include_body === true, wait = bounded(args.wait_ms, 0, 0, 30000), inWindow = windowOf(args);
      const all = () => numbered(network(), (entry) => (entry.id !== undefined ? `${entry.run ?? 0}:${entry.id}` : null));
      if (args.start === 'now') { const rows = all(); return [text({ requests: [], next: rows.length ? rows.at(-1).seq : 0, note: 'Following from now on: pass since with this next in the following calls.' })]; }
      const pick = () => all().filter((row) => inWindow(row) && (!needle || `${row.entry.method} ${row.entry.url}`.toLowerCase().includes(needle)));
      let rows = pick(); for (const until = now() + wait; !rows.length && now() < until;) { await sleep(200); rows = pick(); }
      const every = all(), next = every.length ? every.at(-1).seq : Number.isFinite(Number(args.since)) ? Number(args.since) : 0, clip = (value) => (value.length > 20000 ? `${value.slice(0, 20000)}…` : value);
      const out = rows.slice(-limit).map(({ seq, entry }) => compact({ seq, run: entry.run, method: entry.method, url: entry.url, status: entry.status, complete: !!entry.done, durationMs: entry.ms, contentType: entry.contentType, responseBytes: entry.responseBytes ?? entry.size,
        mock: entry.mockedBy, blockedByUser: entry.blockedBy, redirectedTo: entry.mappedUrl ?? entry.via, followedTo: entry.finalUrl, outcome: entry.outcome, error: entry.error, note: entry.note,
        transport: entry.ws ? 'WebSocket' : entry.socket ? 'BSD socket' : entry.method === 'SERVICE' ? 'service report' : undefined,
        ...(withBody ? { requestHeaders: entry.requestHeaders, requestBody: typeof entry.requestBody === 'string' ? clip(entry.requestBody) : undefined, responseHeaders: entry.responseHeaders, responseBody: typeof entry.responseBody === 'string' ? clip(entry.responseBody) : undefined } : {}) }));
      return [text({ requests: out, next })];
    },
    async execution_log(args) {
      const needle = args.contains ? String(args.contains).toLowerCase() : null, limit = bounded(args.limit, 200, 1, 4000);
      const lines = trace().filter((line) => !needle || line.toLowerCase().includes(needle)).slice(-limit);
      return [text(lines.length ? lines.join('\n') : `No line${needle ? ' with that text' : ''} in the execution log.`), text({ count: lines.length, total: trace().length })];
    },
    async events(args) {
      syncEvents();
      const latestSeq = eventHistory.length ? eventHistory.at(-1).seq : eventSeq;
      if (args.start === 'now') return [text({ events: [], next: latestSeq })];
      const since = Number.isFinite(Number(args.since)) ? Number(args.since) : 0;
      const limit = bounded(args.limit, 100, 1, 500);
      const wait = bounded(args.wait_ms, 0, 0, 30000);
      const types = Array.isArray(args.types) && args.types.length ? new Set(args.types.map(String)) : null;
      const pick = () => { syncEvents(); return eventHistory.filter((ev) => ev.seq > since && (!types || types.has(ev.kind))); };
      let items = pick();
      for (const until = now() + wait; !items.length && now() < until;) { await sleep(200); items = pick(); }
      const next = eventHistory.length ? eventHistory.at(-1).seq : eventSeq;
      return [text({ events: items.slice(-limit), next })];
    },
    async export_har(args) {
      const needle = args.contains ? String(args.contains).toLowerCase() : null;
      const limit = bounded(args.limit, 200, 1, 2000);
      const rows = network().filter((entry) => !needle || `${entry.method ?? ''} ${entry.url ?? ''}`.toLowerCase().includes(needle)).slice(-limit);
      const har = harDocumentFromNetlog(rows, { packageName: status()?.app?.bundleId ?? 'app', includeBodies: args.include_bodies !== false, redactSensitive: args.redact_sensitive !== false });
      return [text({ count: har.log.entries.length, har })];
    },
    async set_har_replay(args) {
      if (!harReplay?.set) throw fail('HAR replay is not available on this page.', 'unsupported');
      return [text(await harReplay.set({ har: args.har, capture: args.capture, clear: args.clear, name: args.name, enabled: args.enabled, unmatched: args.unmatched, looseQuery: args.looseQuery, ignoreQuery: args.ignoreQuery, matchBody: args.matchBody, timing: args.timing }))];
    },
    async har_replay_status() {
      if (!harReplay?.status) throw fail('HAR replay is not available on this page.', 'unsupported');
      return [text(await harReplay.status())];
    },
    async diagnostics() { if (typeof diagnostics !== 'function') throw fail('The diagnostics summary is not available on this page.', 'unsupported'); return [text(String(diagnostics() ?? ''))]; },

    // ---- acting on the lab: the page's own controls (they show in Controls like the user's) ----
    async set_mock(args) {
      if (!mocks?.upsert) throw fail('Endpoint mocks are not available on this page.', 'unsupported');
      if (!args.url) throw fail('url is required (https://api.example.com/v1/profile, or a pattern such as *.example.com/v1/*).');
      const headers = args.headers && typeof args.headers === 'object' ? args.headers : undefined, body = args.body === undefined ? '' : typeof args.body === 'string' ? args.body : JSON.stringify(args.body);
      const mode = args.mode === 'json-patch' ? 'json-patch' : 'replace';
      const result = await mocks.upsert({ id: args.id, name: args.name ?? `MCP ${args.method ?? 'ANY'} ${args.url ?? ''}`.slice(0, 120), enabled: args.enabled !== false, ...(mode === 'json-patch' ? { mode } : {}), method: args.method ?? 'ANY', url: args.url, status: args.status ?? 200, headers: headers ?? (typeof args.body === 'object' && args.body !== null ? { 'Content-Type': 'application/json' } : undefined), body, delayMs: args.delay_ms ?? 0, query: args.query });
      return [text({ id: result.id, ...(mode === 'json-patch' ? { mode } : {}), note: mode === 'json-patch' ? 'Listed in Controls › Network › Endpoint mocks (JSON Merge Patch): matching upstream JSON responses are patched with this body.' : 'Listed in Controls › Network › Endpoint mocks of the open app: its next request that matches gets this response without going to the network. Use relaunch so the app fetches again.' })];
    },
    async remove_mock(args) { if (!mocks?.remove) throw fail('Endpoint mocks are not available on this page.', 'unsupported'); return [text(await mocks.remove(String(args.id ?? '')))]; },
    async list_mocks() { if (!mocks?.list) throw fail('Endpoint mocks are not available on this page.', 'unsupported'); return [text(await mocks.list())]; },
    async set_block(args) {
      if (!blocks?.add) throw fail('Blocked calls are not available on this page.', 'unsupported');
      const scope = args.scope === undefined ? (args.host !== undefined && args.url === undefined ? 'host' : 'endpoint') : String(args.scope);
      if (scope === 'host' ? !args.host : !args.url) throw fail(scope === 'host' ? 'host is required for scope "host" (api.example.com, *.example.com, host:port).' : 'url is required for scope "endpoint" (https://api.example.com/v1/profile or /v1/*).');
      const result = await blocks.add({ id: args.id, scope, name: args.name, method: args.method ?? 'ANY', url: args.url, query: args.query, host: args.host, enabled: args.enabled !== false });
      return [text({ id: result.id, note: 'Listed in Controls › Network › Blocked calls of the open app: its next call that matches is not sent and fails at once with a URLSession error. Use relaunch so the app calls again.' })];
    },
    async remove_block(args) { if (!blocks?.remove) throw fail('Blocked calls are not available on this page.', 'unsupported'); return [text(await blocks.remove(String(args.id ?? '')))]; },
    async list_blocks() { if (!blocks?.list) throw fail('Blocked calls are not available on this page.', 'unsupported'); return [text(await blocks.list())]; },
    async host_redirects(args) { if (typeof hostRedirects !== 'function') throw fail('Redirect hosts is not available on this page.', 'unsupported'); return [text(await hostRedirects(Array.isArray(args.rules) ? args.rules : null))]; },
    async export_config(args) {
      if (!config?.export) throw fail('The configuration export is not available on this page.', 'unsupported');
      const parts = Array.isArray(args.parts) && args.parts.length ? args.parts.map(String) : null;
      if (parts) { const bad = parts.filter((part) => !CONFIG_PARTS.includes(part)); if (bad.length) throw fail(`Unknown parts: ${bad.join(', ')} (available: ${CONFIG_PARTS.join(', ')}).`); }
      const result = await config.export(parts), size = JSON.stringify(result).length;
      if (size > MAX_TEXT_CHARS - 2000) throw fail(`The configuration is ${size} characters, more than one answer carries: ask for fewer parts (parts), or use Export in the Controls panel.`);
      return [text(result)];
    },
    async import_config(args) {
      if (!config?.import) throw fail('The configuration import is not available on this page.', 'unsupported');
      let document = args.document; if (typeof document === 'string') { try { document = JSON.parse(document); } catch (error) { throw fail(`document is not valid JSON: ${String(error?.message ?? error).slice(0, 120)}`); } }
      if (document === undefined || document === null || typeof document !== 'object') throw fail('document is required (the object export_config returns as "document", or the text of a file saved with Export).');
      return [text(await config.import(document, { allowPlugins: args.allowPlugins === true }))];
    },
    async device(args) { if (typeof device !== 'function') throw fail('Device settings are not available on this page.', 'unsupported'); return [text(await device(args.set && typeof args.set === 'object' ? args.set : null))]; },

    // ---- input: real pointer, wheel and text input events to the engine, as the device view sends them ----
    async tap(args) {
      if (!input?.tap) throw fail('Input is not available on this page.', 'unsupported');
      const before = needApp().frames, point = await pointOf(args);
      await input.tap(point.x, point.y, { holdMs: bounded(args.hold_ms, 60, 10, 5000) });
      return afterInput({ tapped: { x: Math.round(point.x * 100) / 100, y: Math.round(point.y * 100) / 100 }, element: point.element }, before, args);
    },
    async swipe(args) {
      if (!input?.swipe) throw fail('Input is not available on this page.', 'unsupported');
      const before = needApp().frames, from = await pointOf({ x: args.from_x, y: args.from_y, ref: args.ref, text: args.text, element_key: args.element_key });
      const to = Number.isFinite(args.to_x) && Number.isFinite(args.to_y) ? { x: args.to_x, y: args.to_y } : Number.isFinite(args.dx) || Number.isFinite(args.dy) ? { x: from.x + (Number(args.dx) || 0), y: from.y + (Number(args.dy) || 0) } : null;
      if (!to) throw fail('Give where the finger goes: to_x and to_y (points of the screen), or dx / dy (how far it moves).');
      const ms = bounded(args.duration_ms, 300, 16, 10000);
      await input.swipe({ x: from.x, y: from.y }, to, ms);
      return afterInput({ swiped: { from: { x: from.x, y: from.y }, to, durationMs: ms }, element: from.element }, before, args);
    },
    async scroll(args) {
      if (!input?.wheel) throw fail('Input is not available on this page.', 'unsupported');
      const r = needApp(), before = r.frames, point = (await pointOf(args, { required: false })) ?? (r.frame ? { x: r.frame.width / 2, y: r.frame.height / 2 } : null);
      if (!point) throw fail('The running app has not drawn a frame yet: give x and y, or wait_frame first.', 'no-frame');
      const dx = Number.isFinite(args.dx) ? args.dx : 0, dy = Number.isFinite(args.dy) ? args.dy : dx ? 0 : 300;
      await input.wheel(point.x, point.y, dx, dy);
      return afterInput({ scrolled: { x: point.x, y: point.y, dx, dy }, element: point.element, note: 'Sent as a mouse wheel over that point, as scrolling with a mouse over the device does; swipe drags a finger instead.' }, before, args);
    },
    async scroll_info(args) {
      needApp();
      const info = await query('scrollInfo', { ...(args.handle ? { handle: String(args.handle) } : {}), all: args.all === true });
      return [text(info)];
    },
    async scroll_to(args) {
      const before = needApp().frames;
      const result = await query('scrollTo', {
        ...(args.handle ? { handle: String(args.handle) } : {}),
        ...(args.x !== undefined ? { x: Number(args.x) } : {}),
        ...(args.y !== undefined ? { y: Number(args.y) } : {}),
        ...(args.percent_x !== undefined ? { percentX: Number(args.percent_x) } : {}),
        ...(args.percent_y !== undefined ? { percentY: Number(args.percent_y) } : {}),
        ...(args.steps !== undefined ? { steps: Number(args.steps) } : {}),
      });
      return afterInput({ scroll: result }, before, args);
    },
    async steps(args) {
      if (!Array.isArray(args.steps) || !args.steps.length) throw fail('steps is required (array of 1 to 50 action objects).');
      if (args.steps.length > 50) throw fail('At most 50 steps per call.');
      const stopOnError = args.stop_on_error !== false;
      const stepTrace = [];
      let completed = 0, ok = true;
      for (let i = 0; i < args.steps.length; i++) {
        const step = args.steps[i] ?? {};
        const action = String(step.action ?? '');
        try {
          let detail = null;
          if (action === 'tap') {
            if (!input?.tap) throw fail('Input is not available.', 'unsupported');
            needApp();
            const pt = await pointOf(step);
            await input.tap(pt.x, pt.y, { holdMs: bounded(step.hold_ms, 60, 10, 5000) });
            detail = { tapped: { x: Math.round(pt.x * 100) / 100, y: Math.round(pt.y * 100) / 100 } };
          } else if (action === 'type') {
            if (!input?.type) throw fail('Input is not available.', 'unsupported');
            if (typeof step.value !== 'string') throw fail('type step requires string value.');
            needApp();
            const pt = await pointOf(step, { required: false });
            if (pt) await input.tap(pt.x, pt.y, { holdMs: 60 });
            detail = await input.type({ value: step.value, submit: step.submit === true, focusWaitMs: pt ? 3000 : 0 });
          } else if (action === 'swipe') {
            if (!input?.swipe) throw fail('Input is not available.', 'unsupported');
            needApp();
            const from = await pointOf({ x: step.from_x, y: step.from_y, ref: step.ref, text: step.text, element_key: step.element_key });
            const to = Number.isFinite(step.to_x) && Number.isFinite(step.to_y) ? { x: step.to_x, y: step.to_y } : Number.isFinite(step.dx) || Number.isFinite(step.dy) ? { x: from.x + (Number(step.dx) || 0), y: from.y + (Number(step.dy) || 0) } : null;
            if (!to) throw fail('swipe step needs to_x/to_y or dx/dy.');
            await input.swipe({ x: from.x, y: from.y }, to, bounded(step.duration_ms, 300, 16, 10000));
            detail = { swiped: { from: { x: from.x, y: from.y }, to } };
          } else if (action === 'scroll') {
            if (!input?.wheel) throw fail('Input is not available.', 'unsupported');
            const r = needApp(), pt = (await pointOf(step, { required: false })) ?? (r.frame ? { x: r.frame.width / 2, y: r.frame.height / 2 } : null);
            if (!pt) throw fail('No frame yet for scroll.', 'no-frame');
            const dx = Number.isFinite(step.dx) ? step.dx : 0, dy = Number.isFinite(step.dy) ? step.dy : dx ? 0 : 300;
            await input.wheel(pt.x, pt.y, dx, dy);
            detail = { scrolled: { x: pt.x, y: pt.y, dx, dy } };
          } else if (action === 'wait' || action === 'sleep') {
            const ms = bounded(step.ms, 300, 0, 20000);
            await sleep(ms);
            detail = { waitedMs: ms };
          } else if (action === 'wait_frame') {
            const r = await waitUntilFrame({ after: Number.isFinite(Number(step.after)) ? Number(step.after) : null, timeoutMs: bounded(step.timeout_ms, 15000, 0, 300000), settleMs: bounded(step.settle_ms, 0, 0, 10000) });
            detail = { ready: !!r.frame, frames: r.frames };
          } else if (action === 'wait_ready') {
            const until = now() + bounded(step.timeout_ms, 15000, 100, 300000);
            let screen = null;
            for (;;) { screen = await query('screen', {}); if (screen?.ready?.ready) break; if (now() >= until) throw fail('wait_ready timed out.', 'timeout'); await waitSignal(100); }
            detail = { ready: true };
          } else if (action === 'assert') {
            const elements = await elementsNow();
            const found = elements.some((el) => matchesElementSelector(el, step, uiTracker.resolve));
            const wantAbsent = step.absent === true;
            if (wantAbsent ? found : !found) throw fail(`Assertion failed: element ${wantAbsent ? 'should be absent' : 'not found'}.`);
            detail = { asserted: true };
          } else {
            throw fail(`Unknown step action "${action}" (supported: tap, type, swipe, scroll, wait, wait_frame, wait_ready, assert).`);
          }
          stepTrace.push({ index: i, action, ok: true, ...(detail ? { detail } : {}) });
          completed++;
        } catch (error) {
          ok = false;
          stepTrace.push({ index: i, action, ok: false, error: String(error?.message ?? error) });
          if (stopOnError) break;
        }
      }
      const after = run();
      const els = after.frame ? await query('layoutBounds', {}).catch(() => null) : null;
      const diff = Array.isArray(els) ? uiTracker.diff(els) : null;
      const content = [text(compact({ ok, completed, total: args.steps.length, trace: stepTrace, frames: after.frames, running: after.running, ...(diff ? { uiDiff: diff.hasBaseline ? { summary: diff.summary, lines: diff.lines } : { indexed: diff.added, summary: diff.summary } } : {}) }))];
      if (args.screenshot && after.frame) { const shot = await query('screenshot', shotQueryArgs(args)); content.unshift(await image(shot)); }
      return content;
    },
    async record_screen(args, context) {
      if (!recordScreen) throw fail('Screen recording is not available on this page.', 'unsupported');
      const action = String(args.action ?? '');
      if (action === 'start') return [text({ ...(await recordScreen.start({ fps: args.fps, maxWidth: args.max_width, maxSeconds: args.max_seconds, format: args.format ?? null })), note: 'Recording. Use the other tools, then record_screen with action "stop" (and path) to write the file.' })];
      if (action === 'status') return [text(await recordScreen.status())];
      if (action === 'discard') return [text({ discarded: await recordScreen.discard() })];
      if (action !== 'stop') throw fail('action is start, stop, status or discard.');
      const { blob, ...video } = await recordScreen.stop();
      const slot = args.bridge?.outputs?.recording;
      const kept = 'The video is still kept on the page: call stop again with a valid path, or discard.';
      if (!slot?.id || typeof context?.sendFile !== 'function') throw fail(`${args.bridge?.missing?.recording ?? `record_screen ${args.path ?? ''}: the bridge did not open the output file (use the current lab-mcp.mjs bridge)`}. ${kept}`);
      if (slot.ext && slot.ext !== video.container) throw fail(`The recording is ${video.container} (${video.type}): use a path ending in .${video.container}. ${kept}`);
      await context.sendFile(slot, blob, { ext: video.container });
      await recordScreen.discard();
      return [text({ saved: true, ...video })];
    },
    async type(args) {
      if (!input?.type) throw fail('Input is not available on this page.', 'unsupported');
      if (typeof args.value !== 'string') throw fail('value is required (the text; it replaces what the field holds).');
      const before = needApp().frames, point = await pointOf(args, { required: false });
      if (point) { await input.tap(point.x, point.y, { holdMs: 60 }); }
      const sent = await input.type({ value: args.value, submit: args.submit === true, focusWaitMs: point ? 3000 : 0 });
      return afterInput({ ...sent, ...(point ? { tappedFirst: { x: point.x, y: point.y } } : {}) }, before, args);
    },

    // ---- the apps of the device: the home screen's own paths (install as a dropped file, launch as a tap on the icon, Home) ----
    async apps(args) {
      if (!apps?.list) throw fail('Installed apps are not available on this page.', 'unsupported');
      const action = String(args.action ?? 'list');
      if (action === 'list') return [text(await apps.list())];
      if (action === 'open') { if (!args.id) throw fail('id is required (a bundle id from apps with action "list").'); return afterLaunch(await apps.open(String(args.id)), args); }
      if (action === 'close') return [text(await apps.close())];
      if (action === 'remove') { if (!args.id) throw fail('id is required (a bundle id from apps with action "list").'); return [text(await apps.remove(String(args.id)))]; }
      throw fail('action is list, open, close or remove.');
    },
    /** An .ipa (or a zipped .app) on the machine where the bridge runs: `args.bridge`, put there by the bridge, is { file: { id, name, size } } or { missing: reason }. */
    async install_app(args, context) {
      if (!apps?.install) throw fail('Installing apps is not available on this page.', 'unsupported');
      const offered = args.bridge?.file;
      if (!offered || typeof context?.fetchFile !== 'function') throw fail(args.bridge?.missing ? `install_app: ${args.path ?? ''}: ${args.bridge.missing}` : 'The bridge did not offer the file (use the current lab-mcp.mjs bridge and pass path).', 'no-file');
      const file = await context.fetchFile(offered);
      const installed = await apps.install(file, { open: args.open !== false });
      return args.open === false ? [text(installed)] : afterLaunch(installed, args);
    },
    async relaunch(args) { if (typeof relaunch !== 'function') throw fail('Relaunch is not available on this page.', 'unsupported'); return afterLaunch(await relaunch(), args); },
    async reload(args) {
      if (typeof relaunch !== 'function') throw fail('Reload is not available on this page.', 'unsupported');
      const res = await query('reload', { mode: args.mode === 'reopen' ? 'reopen' : 'recreate' });
      return afterLaunch(res, args);
    },
    /** A simctl command line run by the page's interpreter (simctl.mjs, the Terminal's). `args.bridge`, put there by the bridge: { files: { path: { id, name, size } }, missing: { path: reason }, outputs: { path: { id } } }. */
    async simctl(args, context) {
      if (typeof simctl !== 'function') throw fail('The simctl command interpreter is not available on this page.', 'unsupported');
      const command = typeof args.command === 'string' && args.command.trim() ? args.command.trim() : null;
      if (!command) throw fail('Pass command (the line, e.g. "xcrun simctl listapps booted"). "simctl help" lists what there is.');
      const local = args.bridge ?? {};
      const choose = async (path) => { const file = local.files?.[path]; if (file && typeof context?.fetchFile === 'function') return context.fetchFile(file); throw new Error(`${path}: ${local.missing?.[path] ?? 'the bridge did not offer this file (a .app folder cannot be sent: use an .ipa or a .zip, and the current lab-mcp.mjs bridge)'}`); };
      const result = await simctl(command, { choose }), content = [], notes = [];
      if (result?.download?.blob) {
        content.push(await image({ blob: result.download.blob, type: result.download.blob.type || 'image/png' }));
        const slot = Object.values(local.outputs ?? {})[0], missing = Object.values(local.missing ?? {})[0];
        if (slot?.id && typeof context?.sendFile === 'function') await context.sendFile(slot, result.download.blob);
        else notes.push(missing ? `the file was not written on the bridge's machine: ${missing}` : 'no file was written: the image is in this answer (name a file after "screenshot" to have the bridge write it on its machine)');
      }
      const output = `${result?.download?.blob ? '' : result?.stdout ?? ''}${result?.stderr ?? ''}`;
      content.push(text(output || (result?.download?.blob ? '(image)' : '(no output)')));
      if ((result?.code ?? 0) !== 0 || notes.length) content.push(text({ exit: result?.code ?? 0, ...(notes.length ? { lab: notes } : {}) }));
      return Object.assign(content, { isError: (result?.code ?? 0) !== 0 });
    },

    // ---- Code intelligence & patching ----
    async code_search(args) {
      return vm('codeSearch', { query: String(args.query ?? ''), ...(args.kind ? { kind: String(args.kind) } : {}), includeLibraries: args.include_libraries === true, limit: bounded(args.limit, 80, 1, 300) });
    },
    async code_decompile(args) {
      return vm('codeDecompile', { className: String(args.class_name ?? ''), ...(args.method ? { method: String(args.method) } : {}), ...(args.signature ? { signature: String(args.signature) } : {}) });
    },
    async code_disassemble(args) {
      return vm('codeDisassemble', { ...(args.class_name ? { className: String(args.class_name) } : {}), ...(args.method ? { method: String(args.method) } : {}), ...(args.signature ? { signature: String(args.signature) } : {}), ...(args.symbol ? { symbol: String(args.symbol) } : {}), ...(args.address !== undefined ? { address: args.address } : {}), maxInstructions: bounded(args.max_instructions, 128, 1, 512) });
    },
    async code_class_info(args) {
      return vm('codeClassInfo', { className: String(args.class_name ?? ''), ...(args.inherited !== undefined ? { inherited: args.inherited } : {}), ...(args.limit !== undefined ? { limit: bounded(args.limit, 300, 1, 1000) } : {}) });
    },
    async code_files(args) {
      return vm('codeFiles', { ...(args.match ? { match: String(args.match) } : {}), ...(args.limit !== undefined ? { limit: bounded(args.limit, 500, 1, 2000) } : {}) });
    },
    async code_read_file(args) {
      return vm('codeReadFile', { path: String(args.path ?? ''), ...(args.encoding ? { encoding: String(args.encoding) } : {}), ...(args.max_bytes !== undefined ? { maxBytes: bounded(args.max_bytes, 262144, 1, 2097152) } : {}) });
    },
    async code_edit_file(args) {
      return vm('codeEditFile', { path: String(args.path ?? ''), content: String(args.content ?? ''), ...(args.encoding ? { encoding: String(args.encoding) } : {}) });
    },
    async code_revert_file(args) {
      return vm('codeRevertFile', { ...(args.path ? { path: String(args.path) } : {}) });
    },
    async code_edit_method(args) {
      return vm('codeEditMethod', { className: String(args.class_name ?? ''), method: String(args.method ?? ''), ...(args.signature ? { signature: String(args.signature) } : {}), ...('returns' in args ? { returns: args.returns, hasReturns: true } : {}), ...(args.throws !== undefined ? { throws: args.throws } : {}), ...(args.asm !== undefined ? { asm: args.asm } : {}) });
    },

    // ---- ARM64 & Mach-O debugger ----
    async debug_attach() { return vm('debugAttach', {}); },
    async debug_detach() { return vm('debugDetach', {}); },
    async debug_set_breakpoint(args) {
      return vm('debugSetBreakpoint', { ...(args.class_name ? { className: String(args.class_name) } : {}), ...(args.method ? { method: String(args.method) } : {}), ...(args.signature ? { signature: String(args.signature) } : {}), ...(args.symbol ? { symbol: String(args.symbol) } : {}), ...(args.address !== undefined ? { address: args.address } : {}) });
    },
    async debug_remove_breakpoint(args) {
      return vm('debugRemoveBreakpoint', { ...(args.id ? { id: String(args.id) } : {}), ...(args.class_name ? { className: String(args.class_name) } : {}), ...(args.method ? { method: String(args.method) } : {}), ...(args.address !== undefined ? { address: args.address } : {}) });
    },
    async debug_breakpoints() { return vm('debugBreakpoints', {}); },
    async debug_pause() { return vm('debugPause', {}); },
    async debug_continue() { return vm('debugContinue', {}); },
    async debug_step(args) { return vm('debugStep', { mode: String(args.mode ?? 'into') }); },
    async debug_run_to(args) { return vm('debugRunTo', { address: args.address }); },
    async debug_threads() { return vm('debugThreads', {}); },
    async debug_stack() { return vm('debugStack', {}); },
    async debug_locals(args) { return vm('debugLocals', { ...(args.tid !== undefined ? { tid: Number(args.tid) } : {}) }); },
    async debug_evaluate(args) { return vm('debugEvaluate', { expr: String(args.expr ?? ''), ...(args.tid !== undefined ? { tid: Number(args.tid) } : {}) }); },
    async debug_set_local(args) { return vm('debugSetLocal', { name: String(args.name ?? ''), value: args.value, ...(args.tid !== undefined ? { tid: Number(args.tid) } : {}) }); },
    async debug_wait(args) {
      needApp();
      const timeoutMs = bounded(args.timeout_ms, 15000, 100, 300000);
      if (typeof onDebugEvent !== 'function') throw fail('Debugger event listener is unavailable on this page.', 'unsupported');
      const ev = await new Promise((resolve, reject) => {
        let done = false;
        const finish = (v, isErr = false) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          off?.();
          if (isErr) reject(v); else resolve(v);
        };
        const off = onDebugEvent((e) => { if (e?.type === 'paused') finish(e); });
        const timer = setTimeout(() => finish(fail(`Debugger did not pause within ${timeoutMs} ms.`, 'timeout'), true), timeoutMs);
      });
      return [text(ev)];
    },
  };
  return {
    names: [...MCP_TOOL_NAMES.filter((name) => name in tools), ...Object.keys(tools).filter((name) => !MCP_TOOL_NAMES.includes(name))],   // in the listed order; a tool missing from either side shows in tests/lab-mcp.test.mjs
    /** execute(name, args, context) -> { content: [...], isError }; context: { fetchFile(file), sendFile(slot, blob) } of the link (mcp-link.mjs). */
    async execute(name, args = {}, context = {}) {
      const tool = Object.hasOwn(tools, name) ? tools[name] : null;
      if (!tool) return { isError: true, content: [text(`Unknown tool: ${name}`)] };
      try { const content = await tool(args && typeof args === 'object' ? args : {}, context); return { content, isError: content.isError === true }; }
      catch (error) { return { isError: true, content: [text(`${error?.code ? `[${error.code}] ` : ''}${error?.message ?? error}`)] }; }
    },
  };
}
