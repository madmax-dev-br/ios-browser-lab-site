// Dedicated module Worker runtime for page plugins (matching apk-browser-lab's src/plugin-runtime.js `lab` contract).
// Serialized with Function.prototype.toString() into a Blob URL so each plugin runs in its own isolated Worker.
// Self-contained: no closure over outer module variables inside pluginWorkerMain.

export function pluginWorkerMain(scope) {
  const post = (message) => { try { scope.postMessage(message); } catch { /* page gone */ } };
  const MAX_TEXT = 4000, UI_FLUSH_MS = 100, UI_MAX_OPS = 200;
  const pending = new Map(), handlers = new Map();
  let nextCall = 1, started = false;

  const textOf = (value) => {
    if (typeof value === 'string') return value;
    try {
      const seen = new WeakSet();
      return JSON.stringify(value, (_k, item) => {
        if (typeof item === 'bigint') return String(item);
        if (item && typeof item === 'object') {
          if (seen.has(item)) return '[cycle]';
          seen.add(item);
        }
        return item;
      });
    } catch { return String(value); }
  };
  const clip = (text) => { text = String(text); return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + '…' : text; };

  const consoleOut = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    consoleOut[level] = (...args) => post({ t: 'console', level, text: clip(args.map(textOf).join(' ')) });
  }
  try { scope.console = Object.assign(Object.create(scope.console ?? null), consoleOut); } catch { /* read-only console */ }

  const reportError = (error, phase) => post({
    t: 'error',
    phase,
    message: clip(error?.message ?? String(error)),
    stack: clip(String(error?.stack ?? '')).split('\n').slice(0, 12).join('\n'),
  });
  scope.addEventListener?.('error', (event) => { event.preventDefault?.(); reportError(event.error ?? { message: event.message }, 'uncaught'); });
  scope.addEventListener?.('unhandledrejection', (event) => { event.preventDefault?.(); reportError(event.reason, 'promise'); });

  const call = (method, args) => new Promise((resolve, reject) => {
    const id = nextCall++;
    pending.set(id, { resolve, reject });
    post({ t: 'call', id, method, args });
  });

  // Coalesced UI ops flushed at most every UI_FLUSH_MS
  let uiOps = [], uiTimer = null;
  const flushUi = () => {
    uiTimer = null;
    if (!uiOps.length) return;
    const ops = uiOps;
    uiOps = [];
    post({ t: 'ui', ops });
  };
  const pushUi = (op) => {
    if (op.op === 'clear') uiOps = [];
    else if (op.id !== undefined) uiOps = uiOps.filter((o) => o.id !== op.id || o.op === 'clear');
    else if (op.op === 'badge') uiOps = uiOps.filter((o) => o.op !== 'badge');
    uiOps.push(op);
    if (uiOps.length > UI_MAX_OPS) uiOps = uiOps.slice(uiOps.length - UI_MAX_OPS);
    if (uiTimer === null) uiTimer = setTimeout(flushUi, UI_FLUSH_MS);
  };
  const blockId = (options) => (options && options.id !== undefined && options.id !== null ? String(options.id).slice(0, 80) : undefined);
  const plain = (value) => { try { return JSON.parse(textOf(value)); } catch { return String(value); } };

  const ui = Object.freeze({
    text: (text, options) => pushUi({ op: 'text', id: blockId(options), text: clip(textOf(text)) }),
    kv: (object, options) => pushUi({
      op: 'kv',
      id: blockId(options),
      entries: Object.entries(object ?? {}).slice(0, 200).map(([k, v]) => [clip(k), clip(typeof v === 'string' ? v : textOf(v))]),
    }),
    table: (rows, columns, options) => {
      if (columns && !Array.isArray(columns) && typeof columns === 'object') { options = columns; columns = null; }
      const list = Array.isArray(rows) ? rows.slice(0, 500) : [];
      const cols = (Array.isArray(columns) && columns.length ? columns : [...new Set(list.flatMap((row) => (row && typeof row === 'object' ? Object.keys(row) : [])))]).slice(0, 20).map(String);
      pushUi({
        op: 'table',
        id: blockId(options),
        columns: cols,
        rows: list.map((row) => cols.map((col, ci) => {
          const val = Array.isArray(row) ? row[ci] : row?.[col];
          return val === undefined || val === null ? '' : clip(typeof val === 'string' ? val : textOf(val)).slice(0, 500);
        })),
      });
    },
    json: (value, options) => pushUi({ op: 'json', id: blockId(options), value: plain(value) }),
    image: (image, options) => {
      const blob = image && typeof image === 'object' && 'blob' in image ? image.blob : image;
      pushUi({ op: 'image', id: blockId(options), blob, caption: clip(textOf(options?.caption ?? '')), width: image?.width, height: image?.height });
    },
    clear: () => pushUi({ op: 'clear' }),
    badge: (text) => pushUi({ op: 'badge', text: clip(textOf(text ?? '')).slice(0, 40) }),
  });

  const wrapError = (error) => Object.assign(new Error(error?.message ?? 'Query failed.'), { code: error?.code ?? 'failed' });
  let watchMinMs = 250;
  const watches = new Set(), readyWrappers = new Map(), modals = new Map(), buttons = new Map();
  let modalSubscribed = false;

  const buttonConfig = (options) => {
    const out = {};
    for (const key of ['id', 'label', 'icon', 'title', 'variant', 'disabled', 'placement']) {
      if (options?.[key] !== undefined) out[key] = options[key];
    }
    return out;
  };

  async function runClick(data) {
    const id = String(data.id ?? ''), entry = buttons.get(id), list = entry ? [...entry.handlers] : [];
    let ok = true, message = '';
    await Promise.all(list.map(async (fn) => {
      try { await fn({ id, by: data.by === 'mcp' ? 'mcp' : 'user', button: entry.handle }); }
      catch (error) { ok = false; message = clip(error?.message ?? String(error)).slice(0, 400); reportError(error, `button('${id}')`); }
    }));
    if (uiTimer !== null) { clearTimeout(uiTimer); flushUi(); }
    post({ t: 'clicked', id, ok, handlers: list.length, ...(ok ? {} : { error: message }) });
  }

  function buttonHandle(id) {
    let entry = buttons.get(id);
    if (entry) return entry;
    entry = { handlers: new Set(), state: null, handle: null };
    const listen = (fn) => { if (typeof fn !== 'function') throw new TypeError('button.onClick(function)'); entry.handlers.add(fn); return () => entry.handlers.delete(fn); };
    entry.handle = Object.freeze({
      id,
      get state() { return entry.state; },
      update: async (changes = {}) => { entry.state = await call('button', { op: 'update', id, config: buttonConfig(changes) }); return entry.state; },
      remove: async () => { buttons.delete(id); return call('button', { op: 'remove', id }); },
      onClick: listen,
    });
    buttons.set(id, entry);
    return entry;
  }

  const targetArg = (target) => {
    if (target === undefined || target === null || typeof target !== 'object') return target ?? null;
    if (target.key !== undefined && target.bounds) return { key: target.key, bounds: {} };
    const out = {};
    for (const key of ['id', 'key', 'testTag', 'viewId', 'nodeId', 'text', 'contentDescription', 'name', 'role', 'kind', 'index']) {
      if (target[key] !== undefined) out[key] = target[key];
    }
    return out;
  };
  const highlightOptions = (options) => {
    const out = {};
    for (const key of ['id', 'color', 'label', 'fill', 'width', 'padding', 'all', 'durationMs', 'required']) {
      if (options?.[key] !== undefined) out[key] = options[key];
    }
    return out;
  };
  const viewOptions = (options) => ({ depth: options?.depth, maxFields: options?.maxFields, maxItems: options?.maxItems, maxString: options?.maxString });
  const pathArg = (path) => (Array.isArray(path) ? path.map((part) => String(part ?? '')) : String(path ?? ''));

  async function pages(query, args, options) {
    const limit = Math.max(1, Math.min(500, Number(options?.limit) || 50));
    const maxPages = Math.max(1, Math.min(500, Number(options?.maxPages) || 100));
    const items = [];
    let after = Number(options?.after) || 0, scanned = 0, done = false, page = 0;
    for (; page < maxPages && items.length < limit && !done; page++) {
      const result = await call(query, { ...args, limit: limit - items.length, after, budgetMs: options?.budgetMs });
      items.push(...(result?.items ?? []));
      scanned += result?.scanned ?? 0;
      done = !!result?.done;
      after = result?.next ?? after;
      if (result?.next === null || result?.next === undefined) done = true;
    }
    return { items, scanned, done, next: done ? null : after, pages: page };
  }

  const lab = {
    on(name, fn) {
      name = String(name);
      if (typeof fn !== 'function') throw new TypeError('lab.on(name, function)');
      if (name === 'ready') {
        let was = false;
        const wrapped = (screen) => { const now = !!screen?.ready?.ready; if (now && !was) fn(screen); was = now; };
        readyWrappers.set(fn, wrapped);
        const off = lab.on('screen', wrapped);
        lab.screen().then((screen) => { if (screen?.ready?.ready && !was) { was = true; fn(screen); } }).catch(() => {});
        return () => { readyWrappers.delete(fn); off(); };
      }
      if (!['screen', 'log', 'network', 'refresh', 'frame', 'modal'].includes(name)) {
        throw new TypeError(`Unknown event: ${name} (use 'screen', 'ready', 'log', 'network', 'refresh' or 'frame')`);
      }
      let set = handlers.get(name);
      if (!set) { set = new Set(); handlers.set(name, set); post({ t: 'sub', name, on: true }); }
      set.add(fn);
      return () => lab.off(name, fn);
    },
    off(name, fn) {
      if (String(name) === 'ready') {
        if (fn) { const w = readyWrappers.get(fn); readyWrappers.delete(fn); if (w) lab.off('screen', w); }
        else { for (const w of readyWrappers.values()) lab.off('screen', w); readyWrappers.clear(); }
        return;
      }
      const set = handlers.get(String(name));
      if (!set) return;
      if (fn) set.delete(fn); else set.clear();
      if (!set.size) { handlers.delete(String(name)); post({ t: 'sub', name: String(name), on: false }); }
    },
    screen: () => call('screen', {}),
    async waitReady(options = {}) {
      const until = Date.now() + Math.max(100, Number(options?.timeoutMs) || 15000);
      for (;;) {
        const screen = await lab.screen();
        if (screen?.ready?.ready) return screen;
        if (Date.now() >= until) {
          throw Object.assign(new Error(`The screen did not become ready: ${(screen?.ready?.waitingFor ?? ['waiting for first frame']).join('; ')}`), { code: 'timeout', screen });
        }
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    reload: (mode = 'recreate') => call('reload', { mode: mode === 'reopen' ? 'reopen' : 'recreate' }),
    mock: (spec = {}) => call('mock', { ...spec, headers: spec?.headers, body: typeof spec?.body === 'string' || spec?.body === undefined ? spec?.body : JSON.stringify(spec.body) }),
    unmock: (id) => call('unmock', { id: String(id ?? '') }),
    mocks: () => call('mocks', {}),
    simctl: (command) => call('simctl', Array.isArray(command) ? { args: command.map(String) } : { command: String(command ?? '') }),
    adb: (command) => call('simctl', Array.isArray(command) ? { args: command.map(String) } : { command: String(command ?? '') }),
    async dataUrl(image) {
      const blob = image && typeof image === 'object' && 'blob' in image ? image.blob : image;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
    },
    modal: Object.freeze({
      async open(options = {}) {
        if (!modalSubscribed) {
          modalSubscribed = true;
          lab.on('modal', (event) => {
            const entry = modals.get(event?.id);
            if (!entry) return;
            if (event.type === 'closed') { modals.delete(event.id); for (const fn of entry.close) fn(event.reason); }
            else if (event.type === 'message') for (const fn of entry.message) fn(event.data);
          });
        }
        const { id } = await call('modal', { op: 'open', title: String(options?.title ?? ''), size: String(options?.size ?? 'medium'), html: String(options?.html ?? '') });
        const entry = { message: new Set(), close: new Set() };
        modals.set(id, entry);
        return Object.freeze({
          id,
          update: (changes = {}) => call('modal', { op: 'update', id, ...(changes.title !== undefined ? { title: String(changes.title) } : {}), ...(changes.size !== undefined ? { size: String(changes.size) } : {}), ...(changes.html !== undefined ? { html: String(changes.html) } : {}) }),
          post: (data) => call('modal', { op: 'post', id, data }),
          close: () => call('modal', { op: 'close', id }),
          onMessage: (fn) => { entry.message.add(fn); return () => entry.message.delete(fn); },
          onClose: (fn) => { entry.close.add(fn); return () => entry.close.delete(fn); },
        });
      },
    }),
    layoutBounds: (options = {}) => call('layoutBounds', { names: options?.names !== false }),
    screenshot: (options = {}) => {
      const source = options?.bounds ?? options?.element ?? options?.node ?? null;
      const box = source ? (source.boundsInWindow ?? source.bounds ?? source) : null;
      if (options?.target !== undefined && options?.target !== null) return lab.capture(options.target, options);
      return call('screenshot', {
        key: options?.key ?? null,
        bounds: box ? { left: Number(box.left), top: Number(box.top), right: Number(box.right), bottom: Number(box.bottom) } : null,
        maxWidth: options?.maxWidth,
        type: options?.type,
      });
    },
    find: (target) => call('find', { target: targetArg(target) }),
    capture: (target, options = {}) => call('screenshot', { target: targetArg(target), padding: options?.padding, maxWidth: options?.maxWidth, type: options?.type }),
    async highlight(target, options = {}) {
      const state = await call('highlight', { op: 'show', target: targetArg(target), options: highlightOptions(options) });
      const id = state.id;
      let last = state;
      return Object.freeze({
        id,
        get state() { return last; },
        update: async (changes = {}) => { last = await call('highlight', { op: 'update', id, options: highlightOptions(changes) }); return last; },
        remove: () => call('highlight', { op: 'remove', id }),
      });
    },
    highlights: Object.freeze({ list: () => call('highlight', { op: 'list' }), clear: () => call('highlight', { op: 'clear' }) }),
    frame: () => call('frame', {}),

    // ---- Read-only runtime object & ViewModel inspection (same contract as apk-browser-lab) ----
    viewModels: () => call('viewModels', {}),
    fragments: () => call('fragments', {}),
    activity: () => call('activity', {}),
    viewController: () => call('activity', {}),
    inspect: (handle, options = {}) => call('inspect', { handle: String(handle?.$handle ?? handle?.handle ?? handle ?? ''), options: viewOptions(options) }),
    field: (handle, path = '', options = {}) => call('field', { handle: String(handle?.$handle ?? handle?.handle ?? handle ?? ''), path: pathArg(path), options: viewOptions(options) }),
    statics: (className, options = {}) => call('statics', { className: String(className ?? ''), options: viewOptions(options) }),
    staticField: (className, path = '', options = {}) => call('staticField', { className: String(className ?? ''), path: pathArg(path), options: viewOptions(options) }),
    classes: (match = '', options = {}) => call('classes', { match: String(match ?? ''), limit: options?.limit }),
    instances: (className, options = {}) => pages('instances', { className: String(className ?? ''), subclasses: options?.subclasses !== false }, options),
    referrers: (handle, options = {}) => pages('referrers', { handle: String(handle?.$handle ?? handle?.handle ?? handle ?? '') }, options),
    methods: (target, options = {}) => call('methods', {
      ...(typeof target === 'string' && !/^h[0-9a-f]+\./i.test(target) ? { className: target } : target && typeof target === 'object' && target.static ? { className: String(target.static) } : { handle: String(target?.$handle ?? target?.handle ?? target ?? '') }),
      match: options?.match === undefined ? undefined : String(options.match),
      inherited: options?.inherited !== false,
      limit: options?.limit,
    }),

    async batch(items) {
      if (!Array.isArray(items) || !items.length) throw new TypeError('lab.batch([[name, ...arguments], ...])');
      const specs = items.slice(0, 50).map((item) => {
        const [name, a, b, c] = Array.isArray(item) ? item : [item];
        switch (name) {
          case 'activity': case 'viewModels': case 'fragments': return { query: name, args: {} };
          case 'inspect': return { query: name, args: { handle: String(a?.$handle ?? a?.handle ?? a ?? ''), options: viewOptions(b ?? {}) } };
          case 'field': return { query: name, args: { handle: String(a?.$handle ?? a?.handle ?? a ?? ''), path: pathArg(b ?? ''), options: viewOptions(c ?? {}) } };
          case 'statics': return { query: name, args: { className: String(a ?? ''), options: viewOptions(b ?? {}) } };
          case 'staticField': return { query: name, args: { className: String(a ?? ''), path: pathArg(b ?? ''), options: viewOptions(c ?? {}) } };
          case 'classes': return { query: name, args: { match: String(a ?? ''), limit: b?.limit } };
          case 'methods': return { query: name, args: { ...(typeof a === 'string' && !/^h[0-9a-f]+\./i.test(a) ? { className: a } : { handle: String(a?.$handle ?? a?.handle ?? a ?? '') }), match: b?.match === undefined ? undefined : String(b.match), limit: b?.limit } };
          default: throw new TypeError(`lab.batch: "${String(name).slice(0, 40)}" is not a batchable query`);
        }
      });
      const out = new Array(specs.length);
      let todo = specs.map((_, i) => i);
      for (let round = 0; todo.length && round < 50; round++) {
        const reply = await call('batch', { queries: todo.map((i) => specs[i]) });
        const next = [];
        todo.forEach((index, i) => {
          const result = reply?.results?.[i];
          if (!result || result.skipped) next.push(index);
          else out[index] = result.ok ? { ok: true, value: result.value } : { ok: false, error: { code: result.error?.code ?? 'failed', message: String(result.error?.message ?? 'Query failed.') } };
        });
        todo = next;
      }
      for (const index of todo) out[index] = { ok: false, error: { code: 'busy', message: 'The engine did not get to this query.' } };
      return out;
    },

    watch(handle, path, fn, options = {}) {
      if (typeof fn !== 'function') throw new TypeError('lab.watch(handle, path, function)');
      const requested = Math.max(1, Number(options?.intervalMs) || 500);
      let last, first = true, busy = false, stopped = false, timer = null;
      const tick = async () => {
        if (busy || stopped) return;
        busy = true;
        try {
          const read = handle && typeof handle === 'object' && handle.static
            ? lab.staticField(handle.static, path, options)
            : lab.field(handle, path, options);
          const value = await read, text = textOf(value);
          if (!stopped && (first || text !== last)) {
            const previous = first || last === undefined ? undefined : JSON.parse(last);
            first = false; last = text;
            await fn(value, previous);
          }
        } catch (error) {
          if (error?.code === 'collected' || error?.code === 'bad-handle') stop();
          if (typeof options?.onError === 'function') {
            try { options.onError(error); } catch (inner) { reportError(inner, 'watch'); }
          } else if (error?.code === 'collected') consoleOut.warn(`watch stopped: ${error.message}`);
          else if (error?.code !== 'busy' && error?.code !== 'no-app' && error?.code !== 'no-apk') reportError(error, 'watch');
        } finally { busy = false; }
      };
      const next = () => { if (!stopped) timer = setTimeout(async () => { await tick(); next(); }, Math.max(watchMinMs, requested)); };
      const stop = () => { if (stopped) return; stopped = true; clearTimeout(timer); watches.delete(stop); };
      watches.add(stop); tick(); next();
      return stop;
    },

    async button(options = {}, onClick) {
      if (typeof options === 'string') options = { label: options };
      if (onClick !== undefined && typeof onClick !== 'function') throw new TypeError('lab.button(options, function)');
      const reply = await call('button', { op: 'add', config: buttonConfig(options) });
      const entry = buttonHandle(reply.id);
      if (onClick) { if (reply.replaced) entry.handlers.clear(); entry.handlers.add(onClick); }
      entry.state = reply.button;
      return entry.handle;
    },
    buttons: Object.freeze({
      list: () => call('button', { op: 'list' }),
      clear: async () => { buttons.clear(); return call('button', { op: 'clear' }); },
    }),

    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0))),
    ui,
    info: Object.freeze({ id: '', name: '', packageName: null, bundleId: null }),
  };

  scope.lab = lab;
  scope.onmessage = async ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.t === 'reply') {
      const waiter = pending.get(data.id);
      if (!waiter) return;
      pending.delete(data.id);
      if (data.ok) waiter.resolve(data.value); else waiter.reject(wrapError(data.error));
      return;
    }
    if (data.t === 'click') { runClick(data); return; }
    if (data.t === 'power') {
      const ms = Number(data.watchMinMs);
      if (Number.isFinite(ms)) watchMinMs = Math.max(10, Math.min(1000, ms));
      return;
    }
    if (data.t === 'event') {
      const set = handlers.get(data.name);
      if (!set) return;
      for (const fn of [...set]) {
        try {
          const result = fn(data.data);
          if (result && typeof result.then === 'function') result.then(undefined, (error) => reportError(error, `on('${data.name}')`));
        } catch (error) { reportError(error, `on('${data.name}')`); }
      }
      return;
    }
    if (data.t === 'start' && !started) {
      started = true;
      const pkg = data.info?.packageName ?? null;
      lab.info = Object.freeze({ id: String(data.id ?? ''), name: String(data.name ?? ''), packageName: pkg, bundleId: pkg });
      let body;
      try {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        body = new AsyncFunction('lab', String(data.code ?? ''));
      } catch (error) {
        reportError(error, 'compile');
        post({ t: 'done', ok: false, phase: 'compile' });
        return;
      }
      post({ t: 'started' });
      try {
        await body.call(undefined, lab);
        post({ t: 'done', ok: true });
      } catch (error) {
        reportError(error, 'run');
        post({ t: 'done', ok: false, phase: 'run' });
      }
    }
  };
  post({ t: 'ready' });
}

export const pluginWorkerSource = () => `(${pluginWorkerMain.toString()})(self);\n`;
