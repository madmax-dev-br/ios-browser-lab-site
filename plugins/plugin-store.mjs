// Plugin list persistence & normalization (matching apk-browser-lab's src/plugin-store.js contract).
// Global list kept in localStorage with optional bundle-id filter (`packageFilter`), pure functions testable without a DOM.

export const STORAGE_KEY = 'iosweb.plugins.v1';
export const MAX_PLUGINS = 32;
export const MAX_CODE_CHARS = 200000;
export const MAX_NAME_CHARS = 120;

let counter = 0;
export const newPluginId = () => `pl-${Date.now().toString(36)}-${(++counter).toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

export function blockHeight(value) {
  if (value === 'auto' || value === 'wrap') return value;
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.max(80, Math.min(2000, n)) : 'wrap';
}

export function normalizePlugin(raw = {}) {
  const item = raw && typeof raw === 'object' ? raw : {};
  return {
    id: typeof item.id === 'string' && /^[\w-]{1,64}$/.test(item.id) ? item.id : newPluginId(),
    name: String(item.name ?? '').trim().slice(0, MAX_NAME_CHARS) || 'Untitled extension',
    code: String(item.code ?? '').slice(0, MAX_CODE_CHARS),
    enabled: item.enabled === true,
    packageFilter: String(item.packageFilter ?? '').trim().slice(0, 400),
    updates: item.updates === 'manual' ? 'manual' : 'auto',
    height: blockHeight(item.height),
  };
}

export function validatePlugin(plugin) {
  const errors = [];
  if (!String(plugin.name ?? '').trim()) errors.push({ field: 'name', message: 'Give the extension a name.' });
  if (String(plugin.code ?? '').length > MAX_CODE_CHARS) errors.push({ field: 'code', message: `The code exceeds ${MAX_CODE_CHARS} characters.` });
  if (!String(plugin.code ?? '').trim()) errors.push({ field: 'code', message: 'Write the extension code (or choose a template, or add one from the store).' });
  return { errors };
}

export function loadPlugins(storage = undefined) {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    const list = JSON.parse(store?.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(list) ? list.slice(0, MAX_PLUGINS).map(normalizePlugin) : [];
  } catch { return []; }
}

export function savePlugins(list, storage = undefined) {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    if (!store) return false;
    store.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_PLUGINS).map(normalizePlugin)));
    return true;
  } catch { return false; }
}

export const BLANK_TEMPLATE = {
  id: 'blank',
  name: 'Blank',
  description: 'An empty extension.',
  code: `// Write here. Ready-made ones: the Extensions store (top of the page) or plugins.html#examples.
// Inspect live ViewModels / Swift @Observable stores and screen state.
// Available APIs: lab.viewModels(), lab.activity(), lab.instances(cls),
// lab.inspect(handle), lab.field(handle, path), lab.watch(handle, path, fn),
// lab.classes(match), lab.layoutBounds(), lab.find(target), lab.highlight(target),
// lab.screenshot(), lab.button(opts, onClick), lab.ui.{text, kv, table, json, image, badge}.

const vms = (await lab.viewModels()).filter(item => !item.library);
if (!vms.length) {
  lab.ui.text('No app ViewModel found yet. Click Refresh once the screen loads.', { id: 'vm' });
} else {
  const vm = vms[0];
  const state = await lab.inspect(vm.handle, { depth: 2 });
  lab.ui.badge(vm.className.split('.').pop());
  lab.ui.json(state, { id: 'vm' });
}
`,
};

export const PLUGIN_TEMPLATES = Object.freeze([
  BLANK_TEMPLATE,
  {
    id: 'viewmodel-watch',
    name: 'Observe ViewModel / Store',
    description: 'Finds the active ViewModel or Swift @Observable Store and inspects its properties live.',
    code: `// Finds app ViewModels / Stores and refreshes their properties on every screen update or button click.
async function refresh() {
  const vms = (await lab.viewModels()).filter(item => !item.library);
  if (!vms.length) {
    lab.ui.badge('0');
    lab.ui.text('Waiting for an app ViewModel / Store on screen…', { id: 'summary' });
    return;
  }
  lab.ui.badge(String(vms.length));
  lab.ui.table(vms.map(v => ({ Class: v.className, Owner: v.owner?.label ?? '—', Handle: v.handle })), ['Class', 'Owner', 'Handle'], { id: 'list' });
  const details = await lab.inspect(vms[0].handle, { depth: 2 });
  lab.ui.json(details, { id: 'fields' });
}

await lab.button({ id: 'inspect-now', label: 'Inspect ViewModel', icon: '🔍', variant: 'primary' }, refresh);
lab.on('refresh', refresh);
lab.on('screen', refresh);
await refresh();
`,
  },
  {
    id: 'screen-elements',
    name: 'Screen components & highlight',
    description: 'Lists visible text components from the current frame and highlights the first one.',
    code: `// Reads visible elements from the rendered frame and lets you highlight any text element.
let activeHighlight = null;

async function scan() {
  const items = await lab.layoutBounds();
  const texts = items.filter(el => el.texts.length > 0);
  lab.ui.badge(String(texts.length));
  lab.ui.table(
    texts.slice(0, 40).map(el => ({
      Text: el.texts.join(' '),
      Kind: el.kind,
      Bounds: el.bounds ? \`\${Math.round(el.bounds.left)},\${Math.round(el.bounds.top)} \${Math.round(el.size.width)}×\${Math.round(el.size.height)}\` : '—',
    })),
    ['Text', 'Kind', 'Bounds'],
    { id: 'elements' },
  );
  if (activeHighlight) { await activeHighlight.remove(); activeHighlight = null; }
  if (texts[0]) activeHighlight = await lab.highlight(texts[0], { color: '#0a84ff', label: texts[0].texts[0] });
}

await lab.button({ id: 'scan', label: 'Scan screen', icon: '📐' }, scan);
lab.on('screen', scan);
lab.on('refresh', scan);
await scan();
`,
  },
  {
    id: 'network-watcher',
    name: 'Network & Console monitor',
    description: 'Tracks app network calls and console logs in real time.',
    code: `// Collects live network requests and error logs from the running iOS app.
const reqs = new Map();
let errCount = 0;

lab.on('network', batch => {
  for (const r of batch) reqs.set(r.id ?? r.seq ?? r.url, r);
  lab.ui.badge(String(reqs.size));
  lab.ui.table(
    [...reqs.values()].slice(-30).reverse().map(r => ({
      Method: r.method ?? 'GET',
      Status: r.status ?? (r.error ? 'ERR' : '…'),
      URL: r.url ?? '',
      ms: r.ms != null ? Math.round(r.ms) : '',
    })),
    ['Method', 'Status', 'URL', 'ms'],
    { id: 'net' },
  );
});

lab.on('log', batch => {
  const errs = batch.filter(l => l.level === 'error' || l.level === 'fault' || l.stream === 'stderr');
  if (errs.length) {
    errCount += errs.length;
    lab.ui.kv({ Errors: errCount, Last: errs.at(-1).message }, { id: 'errors' });
  }
});

lab.ui.text('Listening to network requests and console logs…', { id: 'net' });
`,
  },
]);

export function blankPlugin() {
  return normalizePlugin({ name: 'New extension', code: BLANK_TEMPLATE.code, enabled: true });
}
