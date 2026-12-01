// The dock panels and the App summary: the iOS counterparts of the Android page's Execution log, Logcat, Network, Code and Examples tools.
import { readContainer, parseMachO, readSymbols, libraryShortName } from './ios/macho.mjs?b=c70815121b69b3a52dc2ea1e56e006830eea421a';
import { formatBytes } from './ios/analyze.mjs?b=c70815121b69b3a52dc2ea1e56e006830eea421a';
import { scrubPaths } from './diagnostics-summary.mjs?b=c70815121b69b3a52dc2ea1e56e006830eea421a';
import { renderRequestDetails } from './lib/netlog-details.js?b=c70815121b69b3a52dc2ea1e56e006830eea421a';
import { REASONS } from './lib/http-reasons.js?b=c70815121b69b3a52dc2ea1e56e006830eea421a';

const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const pad = (n, w = 2) => String(n).padStart(w, '0');
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
const hex = (v) => (v === null || v === undefined ? '—' : `0x${BigInt(v).toString(16)}`);
export function download(name, text, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type })), a = el('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------------------------------------------- execution log
export function createTrace({ $ }) {
  const out = $('trace-output'), count = $('trace-count'); let lines = [];
  const render = () => { out.textContent = lines.length ? lines.join('\n') : 'The log of the lab (what it read from the app, what the engine reported) appears here.'; count.textContent = `${lines.length} event${lines.length === 1 ? '' : 's'}`; out.scrollTop = out.scrollHeight; };
  $('trace-clear').addEventListener('click', () => { lines = []; render(); });
  $('trace-copy').addEventListener('click', () => navigator.clipboard?.writeText(lines.join('\n')).catch(() => {}));
  return { append(line) { lines.push(`${clock(Date.now())}  ${scrubPaths(line)}`); if (lines.length > 4000) lines = lines.slice(-4000); render(); }, get lines() { return lines; } };
}

// -------------------------------------------------------------------------------------------------------------------- console
const LEVELS = ['V', 'D', 'I', 'N', 'E', 'A'];   // stdout, debug, info, default, error, fault
const levelOf = (e) => (e.stream === 'stdout' ? 'V' : e.stream === 'stderr' ? 'E' : ({ debug: 'D', info: 'I', default: 'N', error: 'E', fault: 'A' }[e.level] ?? 'N'));
export function createConsole({ root, getName = () => 'app' }) {
  const q = (s) => root.querySelector(s), out = q('.logcat-lines'), count = q('.logcat-count'), filter = q('.logcat-filter'), level = q('.logcat-level'), auto = q('.logcat-autoscroll');
  let entries = [];
  const formatEntry = (e) => `${clock(e.epoch ?? (e.time ? performance.timeOrigin + e.time : Date.now()))}  ${e.stream === 'oslog' ? `[${e.subsystem ?? 'app'}${e.category ? `:${e.category}` : ''}] ` : `${e.stream}: `}${e.message}`;
  const matches = (e) => LEVELS.indexOf(levelOf(e)) >= LEVELS.indexOf(level.value === 'V' ? 'V' : level.value) && (!filter.value.trim() || `${e.subsystem ?? ''} ${e.message}`.toLowerCase().includes(filter.value.trim().toLowerCase()));
  const render = () => {
    const rows = entries.filter(matches).slice(-2000).map((e) => { const d = el('div', `logcat-row level-${levelOf(e)}`); d.textContent = formatEntry(e); return d; });
    if (!rows.length) rows.push(el('div', 'logcat-empty', entries.length ? 'No line matches the filter.' : 'The app\'s console will appear here (stdout, stderr and os_log).'));
    out.replaceChildren(...rows); count.textContent = `${entries.length} line${entries.length === 1 ? '' : 's'}`;
    if (auto.checked) out.scrollTop = out.scrollHeight;
  };
  filter.addEventListener('input', render); level.addEventListener('change', render);
  q('.logcat-clear').addEventListener('click', () => { entries = []; render(); });
  q('.logcat-save').addEventListener('click', () => download(`console-${getName().replace(/[^A-Za-z0-9._-]+/g, '_')}.txt`, `${entries.map(formatEntry).join('\n')}\n`));
  render();
  return { push(entry) { entries.push(...(Array.isArray(entry) ? entry : [entry])); if (entries.length > 20000) entries = entries.slice(-20000); render(); }, clear() { entries = []; render(); }, get entries() { return entries; } };
}

// -------------------------------------------------------------------------------------------------------------------- network
/** The panel's entry -> the entry the request window (lib/netlog-details.js, the Android lab's) reads. */
export function detailEntryOf(e) {
  let host = e.host, path = e.path;
  if (host === undefined) { try { const u = new URL(e.url); host = u.host; path = u.pathname + u.search; } catch { host = ''; path = e.url ?? ''; } }
  const failed = !!e.error, outcome = e.blockedBy ? 'blocked-by-user' : e.outcome === 'timeout' || e.outcome === 'offline' ? e.outcome : failed ? 'error' : e.status ? 'response' : e.done ? 'error' : 'pending';
  return { ...e, host, path, outcome, complete: !!e.done, durationMs: e.ms, responseBytes: e.responseBytes ?? e.size, mockLabel: e.mockedBy ?? e.mockLabel,
    failure: e.failure ?? (failed ? { type: 'NSURLErrorDomain', message: e.error } : null), api: e.api ?? (e.ws ? 'WebSocket' : e.socket ? 'BSD socket' : e.method === 'SERVICE' ? 'service report' : 'URLSession') };
}
const detailCategory = (d) => (d.outcome === 'blocked-by-user' ? 'blocked' : d.outcome === 'pending' ? 'pending' : d.outcome === 'offline' ? 'refused' : d.outcome === 'response' ? (d.status >= 400 ? 'fail' : d.status >= 300 ? 'redirect' : 'ok') : 'error');

/** `openModal(options)` is the page's modal host (lib/lab-modal.js): a click or Enter on a request opens its window, as on the Android page. createMock(entry) and redirectHost(entry) are the window's buttons. */
export function createNetwork({ root, openModal = null, createMock = null, redirectHost = null }) {
  const q = (s) => root.querySelector(s), rows = q('.netlog-rows'), count = q('.netlog-count'), filter = q('.netlog-filter'), category = q('.netlog-category');
  let entries = [];
  const cat = (e) => (e.ws && !e.error ? 'ok' : e.socket && !e.error && !e.status && e.done ? 'ok' : e.error ? 'error' : e.status >= 500 || e.status >= 400 ? 'fail' : e.status >= 300 ? 'redirect' : e.status >= 200 ? 'ok' : 'error');
  // the window of one request: kept up to date while open (a pending request fills in as it ends); the tab chosen stays for the next one
  let details = null, lastTab = 'overview';
  const keyOf = (e) => `${e.run ?? ''}:${e.id}`;
  const notesOf = (d) => {
    const out = [];
    if (d.blockedBy) out.push(['nld-note-blocked', `Stopped by you: Controls › Network › Blocked calls (${d.blockedBy}). The request was not sent; the app got the error below.`]);
    if (d.mockedBy) out.push(['nld-note-mock', `Answered by the lab, not sent: Controls › Network › Endpoint mocks (${d.mockedBy}).`]);
    if (d.via) out.push(['nld-note-redirect', `Redirect hosts (Controls › Network): sent to ${d.mappedUrl ?? d.via}${d.redirectKey ? ` by the rule ${d.redirectKey}` : ''}. The app sees the URL it asked for; only the browser request went to the target.`]);
    if (d.finalUrl) out.push(['', `The server redirected (3xx) and the browser followed to ${d.finalUrl}; the intermediate responses are not visible to a page.`]);
    if (d.ws) out.push(['', 'WebSocket (NSURLSessionWebSocketTask, carried by the browser\'s WebSocket)']);
    if (d.socket) out.push(['', 'Socket traffic (BSD sockets, carried by the same transport as URLSession)']);
    if (d.note && !d.mockedBy && !d.blockedBy) out.push([d.error ? 'nld-note-error' : '', d.note]);
    if (d.error) out.push(['nld-note-error', `${d.error}${d.note && (d.mockedBy || d.blockedBy) ? ` (${d.note})` : ''}`]);
    return out;
  };
  const statusText = (d) => (d.status ? `${d.status}${REASONS[d.status] ? ` ${REASONS[d.status]}` : ''}` : d.error ? d.error.split(' ')[0] : d.done ? '—' : 'pending');
  const renderDetails = () => {
    if (!details) return; const e = entries.find((x) => keyOf(x) === details.key); if (!e) return;
    const d = detailEntryOf(e); details.modal.setTitle?.(`${d.method} ${d.host}${d.path}`.slice(0, 200));
    renderRequestDetails(details.box, d, { view: details.view, notes: notesOf, on: { view: (next) => { details.view = next; renderDetails(); } },
      actions: { createMock: createMock ? (item) => { details?.modal.close('code'); createMock(item); } : null, redirectHost: redirectHost ? (item) => { details?.modal.close('code'); redirectHost(item); } : null },
      labels: { status: statusText, size: (n) => (n === undefined || n === null ? '' : formatBytes(n)), duration: (ms) => (ms === undefined || ms === null ? '' : `${Math.round(ms)} ms`), time: (t) => (t ? new Date(t).toLocaleTimeString() : ''), category: detailCategory } });
  };
  const openDetails = (e) => {
    if (!openModal) return; if (details) details.modal.close('code');
    const box = document.createElement('div'); box.className = 'nld';
    const d = detailEntryOf(e), modal = openModal({ title: `${d.method} ${d.host}${d.path}`.slice(0, 200), size: 'large', content: box, label: 'Network', onClose: () => { if (details?.modal === modal) { lastTab = details.view.tab; details = null; } } });
    details = { key: keyOf(e), modal, box, view: { tab: lastTab, raw: false } }; renderDetails();
  };
  const render = () => {
    const shown = entries.filter((e) => (category.value === 'all' || cat(e) === category.value) && (!filter.value.trim() || `${e.method} ${e.url}`.toLowerCase().includes(filter.value.trim().toLowerCase())));
    const nodes = shown.map((e) => {
      const d = el('div', `netlog-entry cat-${cat(e)}${e.socket ? ' socket' : ''}`), line = el('div', 'netlog-line');
      let host = e.url, path = ''; try { const u = new URL(e.url); host = u.host; path = u.pathname + u.search; } catch { /* shown whole */ }
      line.append(el('span', '', e.method), el('span', 'netlog-status', e.status ? String(e.status) : e.done ? '—' : '…'), el('span', 'netlog-url', `${host}${path}`), el('span', 'netlog-error', e.error ?? ''), el('span', '', e.size !== undefined ? formatBytes(e.size) : ''), el('span', '', e.ms !== undefined ? `${Math.round(e.ms)} ms` : ''));
      d.append(line);
      if (openModal) { line.tabIndex = 0; line.setAttribute('role', 'button'); line.setAttribute('aria-haspopup', 'dialog'); line.title = 'Show the request'; line.addEventListener('click', () => openDetails(e)); line.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetails(e); } }); }
      if (e.ws) d.classList.add('ws');
      if (e.via || e.note || e.socket || e.ws) d.append(el('div', 'netlog-note', [e.ws ? 'WebSocket (NSURLSessionWebSocketTask, carried by the browser\'s WebSocket)' : '', e.socket ? 'socket traffic (BSD sockets, carried by the same transport as URLSession)' : '', e.via ? `sent to ${e.via} (Redirect hosts)` : '', e.note ?? ''].filter(Boolean).join(' · ')));
      return d;
    });
    if (!nodes.length) nodes.push(el('div', 'netlog-empty', entries.length ? 'No request matches the filter.' : 'The app\'s requests appear here (URLSession through the browser\'s fetch). Nothing is sent unless the app asks.'));
    rows.replaceChildren(...nodes); count.textContent = `${entries.length} request${entries.length === 1 ? '' : 's'}`;
    renderDetails();
  };
  filter.addEventListener('input', render); category.addEventListener('change', render); q('.netlog-clear').addEventListener('click', () => { entries = []; render(); });
  render();
  // an entry with an id that is already listed updates it (a request is sent at its start, then again with its status, size and end)
  return { push(entry) { const at = entry.id !== undefined ? entries.findIndex((x) => x.id === entry.id && x.run === entry.run) : -1; if (at >= 0) entries[at] = { ...entries[at], ...entry }; else entries.push(entry); render(); }, clear() { entries = []; render(); }, get entries() { return entries; } };
}

// ------------------------------------------------------------------------------------------------------------------ diagnostics
/** The summary text: what the app needs, what the page found, and what the engine reported as unsupported, by name. */
export function buildDiagnosticsText(info, engineReports, { engineLabel = null } = {}) {
  const lines = [];
  if (!info) return 'No app is open.';
  lines.push(`App: ${info.displayName ?? info.bundleDir} (${info.bundleId ?? 'no bundle id'}) · ${info.container} · ${info.fileCount} files · ${formatBytes(info.totalSize)}`);
  if (info.notAnApp) { lines.push(`Source-built module: ${info.name} (development engine; not an iOS app bundle)`); }
  else {
    const e = info.executable;
    lines.push(`Executable: ${info.executableName ?? '—'} · ${e?.format ?? '—'} · ${e?.chosen ?? '—'} · ${e?.platformName ?? '—'} · minOS ${e?.minOS ?? '—'} · SDK ${e?.sdk ?? '—'} · ${info.encryption}`);
    lines.push(`Build: ${info.buildKind?.text ?? '—'}${info.buildKind?.why?.length ? ` (${info.buildKind.why.join('; ')})` : ''}`);
    if (info.refusals?.length) { lines.push('', `REFUSED (${info.refusals.length}):`); for (const r of info.refusals) lines.push(`  ${r.code}: ${r.title}. ${r.message}`); }
    lines.push('', `Undefined symbols: ${info.undefinedSymbolCount} (${info.boundImportCount} bound by chained fixups); by library:`);
    for (const l of info.undefinedByLibrary ?? []) { const lib = info.linkedLibraries.find((x) => x.name === l.installName); lines.push(`  ${String(l.count).padStart(4)}  ${l.library}  (${lib?.origin ?? l.installName})`); }
    const embedded = (info.linkedLibraries ?? []).filter((l) => l.origin === 'in the app bundle');
    if (embedded.length) lines.push('', `Libraries in the app bundle: ${embedded.map((l) => l.short).join(', ')}`);
  }
  lines.push('', `Engine: ${engineLabel ?? 'none run yet'}`);
  const unsupported = engineReports.flatMap((r) => r.unsupported ?? []), tolerated = engineReports.flatMap((r) => r.tolerated ?? []);
  lines.push(`Unsupported / unresolved, reported by the engine (${unsupported.length}):`);
  for (const u of unsupported) lines.push(`  [${u.kind}] ${u.name}${u.library ? ` (${u.library})` : ''}${u.where ? ` at ${u.where}` : ''}${u.count ? ` ×${u.count}` : ''}`);
  if (!unsupported.length) lines.push('  none reported');
  lines.push(`Tolerant-mode stubs (${tolerated.length}):`);
  for (const u of tolerated) lines.push(`  [${u.kind}] ${u.name}${u.library ? ` (${u.library})` : ''}`);
  if (!tolerated.length) lines.push('  none');
  for (const r of engineReports) if (r.summary) lines.push('', r.summary);
  return lines.join('\n');
}

export function createDiagnostics({ $ }) {
  const out = $('dg-output'), count = $('dg-count') ?? document.querySelector('.dg-count'); let info = null, reports = [], engineLabel = null;
  const render = () => { out.textContent = info ? buildDiagnosticsText(info, reports, { engineLabel }) : 'The summary (what the app needs that the engine lacks, by name) appears here once an app is open.'; const n = reports.flatMap((r) => r.unsupported ?? []).length; count.textContent = info ? (info.refusals?.length ? `${info.refusals.length} refused` : n ? `${n} unsupported` : 'ok') : 'no app'; };
  $('dg-copy').addEventListener('click', () => navigator.clipboard?.writeText(out.textContent).catch(() => {}));
  render();
  return { setApp(i) { info = i; reports = []; engineLabel = null; render(); }, report(d) { reports.push(d); render(); }, setEngine(label) { engineLabel = label; render(); }, get text() { return out.textContent; } };
}

// ------------------------------------------------------------------------------------------------------------------- container
export function createContainerPanel({ root, onDownload = null }) {
  const tree = root.querySelector('#ct-tree'), count = root.querySelector('.ct-count');
  const render = (data) => {
    if (!data || !data.length) { tree.textContent = 'Nothing yet: the engine reports the files and UserDefaults the app wrote while it runs.'; count.textContent = 'no app'; return; }
    const rows = []; let n = 0;
    const walk = (node, depth) => {
      n++; const row = el('div', 'ct-row'); row.style.paddingLeft = `${depth * 14}px`;
      row.append(el('span', '', `${node.name}${node.children ? '/' : ''}${node.size !== undefined ? `  (${formatBytes(node.size)})` : ''}${node.value !== undefined ? `  = ${JSON.stringify(node.value).slice(0, 240)}` : ''}`));
      if (!node.children && onDownload) { const b = el('button', '', 'Download'); b.type = 'button'; b.addEventListener('click', () => onDownload(node)); row.append(' ', b); }
      rows.push(row); for (const child of node.children ?? []) walk(child, depth + 1);
    };
    for (const root of data) walk(root, 0);
    tree.replaceChildren(...rows); count.textContent = `${n} items`;
  };
  render(null);
  return { set: render };
}

// ------------------------------------------------------------------------------------------------------------ images and symbols
export function createCodePanel({ root, getBundle }) {
  const body = root.querySelector('.cb-body'), count = root.querySelector('.cb-count'), filter = root.querySelector('.cb-filter'), kind = root.querySelector('.cb-symkind');
  const tabs = [...root.querySelectorAll('.cb-tab')];
  let info = null, loaded = null, tab = 'images', symbolImage = null;
  const table = (heads, rows) => { const t = el('table', 'cb-table'), h = el('tr'); for (const x of heads) h.append(el('th', '', x)); t.append(h); for (const r of rows) { const tr = el('tr'); r.forEach((c, i) => { const td = el('td', i === heads.length - 1 ? 'wrap' : '', String(c)); tr.append(td); }); t.append(tr); } return t; };
  async function render() {
    for (const t of tabs) t.setAttribute('aria-pressed', String(t.dataset.tab === tab));
    kind.hidden = tab !== 'symbols';
    if (!info || info.notAnApp) { body.replaceChildren(el('p', 'cp-note', info?.notAnApp ? 'A source-built module has no Mach-O images.' : 'Open an app to see its Mach-O images and symbols.')); count.textContent = info?.notAnApp ? 'module' : 'no app'; return; }
    const nImages = info.images.length + (loaded ?? []).filter((i) => i.system).length;
    count.textContent = `${nImages} image${nImages === 1 ? '' : 's'}`;
    const needle = filter.value.trim().toLowerCase();
    if (tab === 'images') {
      const runtime = new Map((loaded ?? []).map((i) => [i.path, i]));
      const rows = info.images.filter((i) => !needle || i.path.toLowerCase().includes(needle)).map((i) => [i.path, i.arch, i.filetype, i.platformName ?? '—', runtime.has(i.path) ? hex(runtime.get(i.path).base) : `preferred ${hex(i.textVmaddr)}`, hex(i.vmsize), formatBytes(i.size), i.uuid ?? '—', i.encryption ? `cryptid ${i.encryption.cryptid}` : 'none']);
      for (const s of (loaded ?? []).filter((i) => i.system && (!needle || i.path.toLowerCase().includes(needle)))) rows.push([s.path, s.arch, 'dylib', 'system image', hex(s.base), hex(s.size), '—', s.uuid ? String(s.uuid) : '—', 'none']);
      const wrap = el('div'); wrap.append(table(['Image', 'Arch', 'Type', 'Platform', 'Address', 'VM size', 'File', 'UUID', 'Encryption'], rows));
      wrap.append(el('p', 'cp-note', loaded ? 'Addresses are the ones the engine loaded the images at.' : 'The engine has not loaded the images: the address shown is the preferred one from __TEXT (the image is slid when it is loaded).'));
      body.replaceChildren(wrap);
    } else {
      const bundle = getBundle(); if (!bundle) { body.replaceChildren(el('p', 'cp-note', 'No bundle is open.')); return; }
      const pathChoice = symbolImage ?? info.images[0]?.path;
      const wrap = el('div'), select = el('select'); select.setAttribute('aria-label', 'Image');
      for (const i of info.images) { const o = el('option', '', i.path); o.value = i.path; if (i.path === pathChoice) o.selected = true; select.append(o); }
      select.addEventListener('change', () => { symbolImage = select.value; render(); });
      const bytes = await bundle.read(pathChoice), c = readContainer(bytes), slice = c.slices.find((s) => s.arch === 'arm64') ?? c.slices[0], thin = bytes.subarray(slice.offset, slice.offset + slice.size), image = parseMachO(thin);
      const all = readSymbols(thin, image, { limit: 200000 }), dylibs = image.dylibs;
      let shown = all.filter((s) => !s.stab && s.name);
      if (kind.value === 'undefined') shown = shown.filter((s) => s.undefined); else if (kind.value === 'defined') shown = shown.filter((s) => !s.undefined);
      if (needle) shown = shown.filter((s) => s.name.toLowerCase().includes(needle));
      const rows = shown.slice(0, 500).map((s) => [s.undefined ? 'undefined' : s.typeName, s.undefined ? (dylibs[s.ordinal - 1] ? libraryShortName(dylibs[s.ordinal - 1].name) : '—') : hex(s.value), s.weak ? 'weak' : '', s.name]);
      wrap.append(select, el('p', 'cp-note', `${shown.length} symbol${shown.length === 1 ? '' : 's'} (of ${image.symtab?.nsyms ?? 0} in the table)${shown.length > 500 ? ', the first 500 shown: filter to narrow' : ''}. Names are shown mangled (Swift $s… and Objective-C): demangling is a later item.`), table(['Kind', 'Library / address', '', 'Name (mangled)'], rows));
      body.replaceChildren(wrap);
    }
  }
  for (const t of tabs) t.addEventListener('click', () => { tab = t.dataset.tab; render(); });
  filter.addEventListener('input', () => render()); kind.addEventListener('change', () => render());
  root.addEventListener('toggle', () => { if (root.open) render(); });
  render();
  return { setApp(i) { info = i; loaded = null; symbolImage = null; render(); }, setLoaded(images) { loaded = images; render(); } };
}

// ---------------------------------------------------------------------------------------------------------- the App summary
/** The rows of the App summary, from the appInfo of the analysis (or of a source-built module). Each row: [label, value, state]. */
export function summaryRows(info) {
  if (!info) return [];
  if (info.notAnApp) return [['Kind', 'Source-built module (development engine)', 'warn'], ['Module', info.name], ['Arguments', info.args?.join(' ') || 'none'], ['Note', info.note]];
  const e = info.executable, rows = [];
  const add = (label, value, state = '') => { if (value !== null && value !== undefined && value !== '') rows.push([label, String(value), state]); };
  if (info.commandLine) add('Kind', 'command-line program (a bare Mach-O executable: no Info.plist, no UI, runs to its exit status)', 'warn');
  add('Name', info.displayName); add('Bundle id', info.bundleId);
  add('Version', info.shortVersion ? `${info.shortVersion}${info.buildVersion ? ` (${info.buildVersion})` : ''}` : info.buildVersion);
  add('Minimum iOS', info.minimumOS ?? e?.minOS);
  add('Device family', info.deviceFamilyNames?.join(', ') || 'not declared (iPhone)');
  add('Orientations', info.supportedOrientations?.join(', ') || 'not declared');
  add('Launch screen', info.launchScreen ? (info.launchScreen.kind === 'storyboard' ? `storyboard ${info.launchScreen.name}` : info.launchScreen.kind) : 'none');
  add('Scenes', info.sceneManifest ? `scene manifest${info.sceneManifest.multipleScenes ? ', multiple scenes' : ''}; roles: ${Object.keys(info.sceneManifest.configurations).join(', ') || 'none'}` : 'no scene manifest');
  add('Executable', info.executableName);
  add('Architecture', e?.ok ? `${e.chosen}${e.format === 'fat' ? ` (fat: ${e.slices.map((s) => s.arch).join(', ')})` : ' (thin)'}` : e?.error, e?.ok ? (e.hasArm64 ? '' : 'bad') : 'bad');
  add('Platform', e?.ok ? `${e.platformName}, minos ${e.minOS}, SDK ${e.sdk}` : null);
  add('Build', info.buildKind ? `${info.buildKind.text}${info.buildKind.debug ? ' · debug' : ''}` : null);
  add('Encryption', info.encryption, /FairPlay/.test(info.encryption) ? 'bad' : '');
  add('Code signature', info.signature ? `${info.signature.adhoc ? 'ad hoc' : 'signed'}${info.signature.teamId ? `, team ${info.signature.teamId}` : ''}, identifier ${info.signature.identifier}` : e?.hasCodeSignature ? 'present' : 'none');
  add('Provisioning', info.provisioning ? (info.provisioning.readable ? `${info.provisioning.name ?? 'profile'}${info.provisioning.devices ? `, ${info.provisioning.devices} devices` : ''}${info.provisioning.expires ? `, expires ${info.provisioning.expires}` : ''}` : 'embedded.mobileprovision present (not readable)') : info.hasEmbeddedProvision ? 'embedded.mobileprovision' : 'none');
  add('Swift', info.swift?.present ? `yes (${info.swift.sections.length} Swift sections; types: ${Object.entries(info.swift.typeCounts ?? {}).map(([k, n]) => `${n} in ${k}`).join(', ') || 'none'}${info.swift.inDebugDylib ? '; the app code is in the debug dylib' : ''})` : 'no');
  add('Debug dylib', info.debugDylib);
  add('Libraries linked', `${info.linkedLibraries?.length ?? 0}: ${(info.linkedLibraries ?? []).slice(0, 6).map((l) => l.short).join(', ')}${(info.linkedLibraries?.length ?? 0) > 6 ? '…' : ''}`);
  add('Undefined symbols', `${info.undefinedSymbolCount} (${(info.undefinedByLibrary ?? []).slice(0, 4).map((l) => `${l.library} ${l.count}`).join(', ')}…)`);
  add('Embedded frameworks', info.frameworks?.map((f) => f.name).join(', ') || 'none');
  add('Plug-ins', info.plugIns?.join(', ') || 'none'); add('Asset catalog', info.hasAssetsCar ? `Assets.car${info.assetsCar?.names ? ` (BOM store: ${info.assetsCar.names.map((n) => n.name).join(', ')})` : ''}` : 'none');
  add('Localizations', info.lprojs?.join(', ') || 'none'); add('Files', `${info.fileCount} · ${formatBytes(info.totalSize)} · ${info.container}`);
  if (info.warnings?.length) add('Warnings', info.warnings.join(' | '), 'warn');
  return rows;
}

export function renderSummary(dl, info) {
  const rows = summaryRows(info); dl.replaceChildren();
  if (!rows.length) { const dd = el('dd', '', 'No app is open.'); dl.append(el('dt', '', 'App'), dd); return; }
  for (const [label, value, state] of rows) { dl.append(el('dt', '', label)); dl.append(el('dd', state, scrubPaths(value))); }
}

// ------------------------------------------------------------------------------------------------------------------ examples
/** The synthetic example apps another front builds under ../examples/ (01-text … 10-realistic): listed with their file, disabled with "not built" when the file is absent. */
export const EXAMPLE_NAMES = Object.freeze([
  ['01-text', 'Text', 'Text, fonts, weights and styles.'], ['02-layout', 'Layout', 'Stacks, grids, alignment, safe areas and spacing.'], ['03-counter', 'Counter', 'State and a button: a tap changes the screen.'],
  ['03-counter-xcode', 'Counter (Xcode layout)', 'The same app in Xcode\'s debug layout: a stub executable, the code in <App>.debug.dylib and __preview.dylib.'],
  ['04-observable', 'Observable', 'An observable model and its views.'], ['05-list', 'Lists and scrolling', 'Lists, detail screens and scroll views.'], ['06-tabs', 'Tabs', 'Tab view and navigation.'],
  ['07-forms', 'Forms', 'Forms and the standard controls.'], ['08-async', 'Async', 'Tasks, async loading and state.'], ['09-assets', 'Assets and localization', 'Assets.car images and *.lproj strings.'],
  ['10-realistic', 'Realistic app', 'A multi-screen app that combines the above.'],
  ['11-network', 'Network', 'URLSession: GET, POST, a 404 and a timeout, listed in the Network panel. Its server is a test host (api.example-lab.test): point it at your own server in Controls › Network › Redirect hosts.'],
  ['12-persistence', 'Persistence', 'AppStorage, UserDefaults and files in the app container, kept between runs.'],
  ['13-navigation-deep', 'Navigation', 'Navigation paths, sheets, covers, alerts and dialogs.'], ['14-gestures-animation', 'Gestures and animation', 'Drag, tap and long-press gestures with animations.'],
  ['15-text-input', 'Text input', 'Text fields, secure fields, a text editor and validation.'], ['16-lists-advanced', 'Lists, advanced', 'Sections, search, editing, swipe actions and lazy grids.'],
  ['17-graphics', 'Graphics', 'Shapes, paths, gradients and visual effects.'], ['18-localization-accessibility', 'Localization and accessibility', 'Languages, right-to-left layout, Dynamic Type and accessibility modifiers.'],
  // command-style programs: plain Mach-O executables packed as minimal bundles (the same programs are in cmds/ as bare files); they print to the Console and exit
  ['cmd-c-hello', 'C program', 'A C program (libSystem only): prints, computes, allocates.'], ['cmd-objc-hello', 'Objective-C program', 'Objective-C classes, messages and ARC on libobjc (no Foundation).'],
  ['cmd-swift-hello', 'Swift hello', 'Swift on the open runtime (libswiftCore): print and exit.'], ['cmd-swift-lang', 'Swift language tour', 'Generics, protocols, enums, closures, strings and collections.'],
  ['cmd-swift-concurrency', 'Swift concurrency', 'Tasks, task groups, actors, async let and AsyncStream on libswift_Concurrency.'], ['cmd-swift-foundation-light', 'Swift with Foundation', 'A Swift program that uses Foundation (the lab\'s open Foundation).'],
]);
export function createExamples({ $, base, onOpen, onRun }) {
  const list = $('scenario-list'), count = $('catalog-count');
  async function refresh({ published = true } = {}) {
    const cards = []; let built = 0;
    // a site published without the example apps says so once instead of probing for each file
    if (!published) { list.replaceChildren(el('p', 'catalog-loading', 'This site carries no example apps. Open your own iOS developer build (an unencrypted arm64 .ipa or .app) in Open app: it stays in this browser.')); count.textContent = '0'; return 0; }   // site/tools/visit-dist.mjs waits for this '0'
    for (const [id, title, description] of EXAMPLE_NAMES) {
      const candidates = [`${id}.ipa`];
      let url = null, found = null;
      for (const c of candidates) { try { const r = await fetch(new URL(c, base), { method: 'HEAD', cache: 'no-store' }); if (r.ok && !/html/.test(r.headers.get('content-type') ?? '')) { url = new URL(c, base).href; found = c; break; } } catch { /* absent */ } }
      if (found) built++;
      const card = el('article', 'scenario-card'); card.dataset.example = id; card.dataset.state = found ? 'built' : 'not-built';
      const top = el('div', 'scenario-card-top'), badge = el('span', `scenario-badge${found ? ' supported' : ''}`, found ? 'Built' : 'Not built');
      top.append(el('span', 'scenario-file-icon', 'IPA'), badge);
      const isCmd = id.startsWith('cmd-');
      const tags = el('div', 'scenario-tags'); for (const t of isCmd ? ['synthetic', 'command-line'] : ['synthetic', 'SwiftUI']) tags.append(el('span', '', t));
      const actions = el('div', 'scenario-actions'), open = el('button', '', 'Open'), run = el('button', '', 'Run');
      open.type = run.type = 'button'; open.disabled = run.disabled = !found; open.setAttribute('aria-label', `Open ${title}`); run.setAttribute('aria-label', `Run ${title}`);
      const ref = isCmd ? null : new URL(`${id}.png`, base).href;
      if (found) { open.addEventListener('click', () => onOpen(url, id, ref)); run.addEventListener('click', () => onRun(url, id, ref)); }
      else open.title = run.title = `Not built: ${new URL(candidates[0], base).pathname.split('/').slice(-3).join('/')} does not exist yet (run tools/sync-examples.sh)`;
      actions.append(open);   // Open installs and launches it (no separate Run)
      if (found && !isCmd) { const img = el('img', 'scenario-ref'); img.src = new URL(`${id}.png`, base).href; img.alt = `iOS reference screenshot of ${title}`; img.width = 36; img.loading = 'lazy'; actions.prepend(img); }
      card.append(top, el('h3', '', title), el('p', '', description), tags, el('div', 'scenario-filename', found ?? candidates[0]), actions);
      cards.push(card);
    }
    list.replaceChildren(...cards); count.textContent = `${built}/${EXAMPLE_NAMES.length}`;
    return built;
  }
  return { refresh };
}
