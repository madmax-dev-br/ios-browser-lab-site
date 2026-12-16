// The dock panels and the App summary: the iOS counterparts of the Android page's Execution log, Logcat, Network, Code and Examples tools.
import { readContainer, parseMachO, readSymbols, libraryShortName } from './ios/macho.mjs?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { readClassMetadata, classRows } from './ios/objc-classes.mjs?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { formatBytes } from './ios/analyze.mjs?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { scrubPaths } from './diagnostics-summary.mjs?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { renderRequestDetails } from './lib/netlog-details.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { REASONS } from './lib/http-reasons.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';

const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const pad = (n, w = 2) => String(n).padStart(w, '0');
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
const hex = (v) => (v === null || v === undefined ? '—' : `0x${BigInt(v).toString(16)}`);
export function download(name, text, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type })), a = el('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const isPanelOpen = (panel) => !panel || panel.open !== false;
const scheduleFrame = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : (fn(), 0));

// ---------------------------------------------------------------------------------------------------------------- execution log
export function createTrace({ $ }) {
  const out = $('trace-output'), count = $('trace-count'), panel = $('trace') ?? out?.closest?.('details') ?? null;
  let lines = [], dirty = false, raf = 0;
  const updateCount = () => { count.textContent = `${lines.length} event${lines.length === 1 ? '' : 's'}`; };
  const renderNow = () => {
    raf = 0; dirty = false;
    out.textContent = lines.length ? lines.join('\n') : 'The log of the lab (what it read from the app, what the engine reported) appears here.';
    updateCount(); out.scrollTop = out.scrollHeight;
  };
  const schedule = () => {
    updateCount();
    if (!isPanelOpen(panel)) { dirty = true; return; }
    if (!raf) raf = scheduleFrame(renderNow);
  };
  panel?.addEventListener?.('toggle', () => { if (panel.open && dirty) renderNow(); });
  $('trace-clear').addEventListener('click', () => { lines = []; renderNow(); });
  $('trace-copy').addEventListener('click', () => navigator.clipboard?.writeText(lines.join('\n')).catch(() => {}));
  return { append(line) { lines.push(`${clock(Date.now())}  ${scrubPaths(line)}`); if (lines.length > 4000) lines = lines.slice(-4000); schedule(); }, get lines() { return lines; } };
}

// -------------------------------------------------------------------------------------------------------------------- console
const LEVELS = ['V', 'D', 'I', 'N', 'E', 'A'];   // stdout, debug, info, default, error, fault
const levelOf = (e) => (e.stream === 'stdout' ? 'V' : e.stream === 'stderr' ? 'E' : ({ debug: 'D', info: 'I', default: 'N', error: 'E', fault: 'A' }[e.level] ?? 'N'));
export function createConsole({ root, getName = () => 'app' }) {
  const q = (s) => root.querySelector(s), out = q('.logcat-lines'), count = q('.logcat-count'), filter = q('.logcat-filter'), level = q('.logcat-level'), auto = q('.logcat-autoscroll');
  let entries = [], dirty = false, raf = 0;
  const formatEntry = (e) => `${clock(e.epoch ?? (e.time ? performance.timeOrigin + e.time : Date.now()))}  ${e.stream === 'oslog' ? `[${e.subsystem ?? 'app'}${e.category ? `:${e.category}` : ''}] ` : `${e.stream}: `}${e.message}`;
  const matches = (e) => LEVELS.indexOf(levelOf(e)) >= LEVELS.indexOf(level.value === 'V' ? 'V' : level.value) && (!filter.value.trim() || `${e.subsystem ?? ''} ${e.message}`.toLowerCase().includes(filter.value.trim().toLowerCase()));
  const updateCount = () => { count.textContent = `${entries.length} line${entries.length === 1 ? '' : 's'}`; };
  const renderNow = () => {
    raf = 0; dirty = false;
    const rows = entries.filter(matches).slice(-2000).map((e) => { const d = el('div', `logcat-row level-${levelOf(e)}`); d.textContent = formatEntry(e); return d; });
    if (!rows.length) rows.push(el('div', 'logcat-empty', entries.length ? 'No line matches the filter.' : 'The app\'s console will appear here (stdout, stderr and os_log).'));
    out.replaceChildren(...rows); updateCount();
    if (auto.checked) out.scrollTop = out.scrollHeight;
  };
  const schedule = () => {
    updateCount();
    if (!isPanelOpen(root)) { dirty = true; return; }
    if (!raf) raf = scheduleFrame(renderNow);
  };
  root?.addEventListener?.('toggle', () => { if (root.open && dirty) renderNow(); });
  filter.addEventListener('input', renderNow); level.addEventListener('change', renderNow);
  q('.logcat-clear').addEventListener('click', () => { entries = []; renderNow(); });
  q('.logcat-save').addEventListener('click', () => download(`console-${getName().replace(/[^A-Za-z0-9._-]+/g, '_')}.txt`, `${entries.map(formatEntry).join('\n')}\n`));
  renderNow();
  return { push(entry) { entries.push(...(Array.isArray(entry) ? entry : [entry])); if (entries.length > 20000) entries = entries.slice(-20000); schedule(); }, clear() { entries = []; renderNow(); }, get entries() { return entries; } };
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
export function createNetwork({ root, openModal = null, createMock = null, redirectHost = null, blockCalls = null }) {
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
  // what the open window shows of a request: rebuilt only when this changes (another request arriving re-renders the
  // list, not the window, so a scrolled response stays where it is)
  const detailSignature = (d, view) => [view.tab, view.raw, d.status, d.done, d.complete, d.error, d.outcome, d.note, d.finalUrl, d.mappedUrl, d.durationMs,
    d.requestBytes, d.responseBytes, d.requestBody?.length, d.responseBody?.length, d.requestHeaders?.length, d.responseHeaders?.length, d.contentType].join('\u0001');
  const renderDetails = () => {
    if (!details) return; const e = entries.find((x) => keyOf(x) === details.key); if (!e) return;
    const d = detailEntryOf(e), signature = detailSignature(d, details.view);
    if (signature === details.signature) return;
    details.signature = signature;
    // a change of this request (it completed, its body arrived): keep where the window and its bodies were scrolled
    const scrolled = [];
    for (let n = details.box; n && n !== document.body; n = n.parentElement) if (n.scrollTop || n.scrollLeft) scrolled.push([n, n.scrollTop, n.scrollLeft]);
    const pres = [...details.box.querySelectorAll('pre')].map((p) => [p.scrollTop, p.scrollLeft]);
    details.modal.setTitle?.(`${d.method} ${d.host}${d.path}`.slice(0, 200));
    renderRequestDetails(details.box, d, { view: details.view, notes: notesOf, on: { view: (next) => { details.view = next; renderDetails(); } },
      actions: { createMock: createMock ? (item) => { details?.modal.close('code'); createMock(item); } : null, redirectHost: redirectHost ? (item) => { details?.modal.close('code'); redirectHost(item); } : null },
      labels: { status: statusText, size: (n) => (n === undefined || n === null ? '' : formatBytes(n)), duration: (ms) => (ms === undefined || ms === null ? '' : `${Math.round(ms)} ms`), time: (t) => (t ? new Date(t).toLocaleTimeString() : ''), category: detailCategory } });
    for (const [n, top, left] of scrolled) { n.scrollTop = top; n.scrollLeft = left; }
    [...details.box.querySelectorAll('pre')].forEach((p, i) => { if (pres[i]) { p.scrollTop = pres[i][0]; p.scrollLeft = pres[i][1]; } });
  };
  const openDetails = (e) => {
    if (!openModal) return; if (details) details.modal.close('code');
    const box = document.createElement('div'); box.className = 'nld';
    const d = detailEntryOf(e), modal = openModal({ title: `${d.method} ${d.host}${d.path}`.slice(0, 200), size: 'large', content: box, label: 'Network', onClose: () => { if (details?.modal === modal) { lastTab = details.view.tab; details = null; } } });
    details = { key: keyOf(e), modal, box, view: { tab: lastTab, raw: false } }; renderDetails();
  };
  // ---- the menu of a request (right click, the Menu key or Shift+F10), as on the Android page: create a mock of it, redirect its host, ignore its endpoint or host, copy the URL
  let menu = null;
  function closeMenu(restore = true) { if (!menu) return; const { node, opener, cleanup } = menu; menu = null; node.remove(); cleanup(); if (restore && opener?.isConnected) opener.focus?.(); }
  function openMenu(e, x, y, opener) {
    closeMenu(false);
    const entry = detailEntryOf(e); if (entry.scheme === undefined) { try { entry.scheme = new URL(entry.url).protocol.replace(':', ''); } catch { /* no URL: a socket */ } }
    const doc = root.ownerDocument ?? document, node = doc.createElement('div'); node.className = 'netlog-menu'; node.setAttribute('role', 'menu'); node.setAttribute('aria-label', `Actions for ${entry.method} ${entry.host}${entry.path}`);
    const items = [];
    const item = (label, run, enabled = true) => { const button = doc.createElement('button'); button.type = 'button'; button.className = 'netlog-menu-item'; button.setAttribute('role', 'menuitem'); button.textContent = label; button.disabled = !enabled; button.addEventListener('click', () => { closeMenu(false); run(); }); node.append(button); items.push(button); };
    const http = /^https?$/.test(entry.scheme ?? '') && !!entry.host && !entry.ws && !entry.socket && entry.method !== 'SERVICE';
    if (createMock) item('Create a mock of this request…', () => createMock(entry), http);
    if (redirectHost) item(`Redirect ${entry.host}…`, () => redirectHost(entry), !!entry.host);
    if (blockCalls) {
      const on = (scope) => blockCalls.has(scope, entry);
      item(on('endpoint') ? 'Stop ignoring this endpoint' : 'Ignore this endpoint', () => blockCalls.toggle('endpoint', entry), http);
      item(on('host') ? 'Stop ignoring this host' : 'Ignore this host', () => blockCalls.toggle('host', entry), !!entry.host);
    }
    item('Copy URL', () => { globalThis.navigator?.clipboard?.writeText?.(entry.url)?.catch?.(() => {}); }, !!entry.url);
    doc.body.append(node);
    const width = node.offsetWidth || 240, height = node.offsetHeight || 120, view = doc.defaultView ?? globalThis;
    node.style.left = `${Math.max(4, Math.min(x, (view.innerWidth ?? 1024) - width - 4))}px`; node.style.top = `${Math.max(4, Math.min(y, (view.innerHeight ?? 768) - height - 4))}px`;
    const onDown = (event) => { if (!node.contains(event.target)) closeMenu(false); };
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }   // Escape closes the menu only, not the tools panel under it
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const enabled = items.filter((b) => !b.disabled), at = enabled.indexOf(doc.activeElement); enabled[(at + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]?.focus(); }
      if (event.key === 'Tab') closeMenu(false);
    };
    const onScroll = () => closeMenu(false);
    doc.addEventListener('mousedown', onDown, true); doc.addEventListener('keydown', onKey, true); view.addEventListener?.('resize', onScroll); rows.addEventListener('scroll', onScroll);
    menu = { node, opener, cleanup: () => { doc.removeEventListener('mousedown', onDown, true); doc.removeEventListener('keydown', onKey, true); view.removeEventListener?.('resize', onScroll); rows.removeEventListener('scroll', onScroll); } };
    items.find((b) => !b.disabled)?.focus();
  }
  let dirty = false, raf = 0;
  const updateCount = () => { count.textContent = `${entries.length} request${entries.length === 1 ? '' : 's'}`; };
  const renderNow = () => {
    raf = 0; dirty = false;
    const shown = entries.filter((e) => (category.value === 'all' || cat(e) === category.value) && (!filter.value.trim() || `${e.method} ${e.url}`.toLowerCase().includes(filter.value.trim().toLowerCase())));
    const nodes = shown.map((e) => {
      const d = el('div', `netlog-entry cat-${cat(e)}${e.socket ? ' socket' : ''}`), line = el('div', 'netlog-line');
      let route = e.url;
      try { const url = new URL(e.url); route = `${url.host}${url.pathname}`; } catch { /* socket entries may not have a URL */ }
      const status = e.status ?? (e.error ? e.error.match(/^-\d+/)?.[0] ?? 'Error' : e.done ? '—' : '…');
      line.append(el('span', '', e.method), el('span', 'netlog-url', route), el('span', 'netlog-status', String(status)));
      d.append(line);
      if (openModal) { line.tabIndex = 0; line.setAttribute('role', 'button'); line.setAttribute('aria-haspopup', 'dialog'); line.title = 'Show the request'; line.addEventListener('click', () => openDetails(e)); line.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetails(e); } }); }
      if (createMock || redirectHost || blockCalls) {
        line.tabIndex = 0;
        line.addEventListener('contextmenu', (ev) => { ev.preventDefault(); openMenu(e, ev.clientX, ev.clientY, line); });
        line.addEventListener('keydown', (ev) => { if (ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) { ev.preventDefault(); const r = line.getBoundingClientRect(); openMenu(e, r.left + 24, r.bottom, line); } });
      }
      if (e.ws) d.classList.add('ws');
      return d;
    });
    if (!nodes.length) nodes.push(el('div', 'netlog-empty', entries.length ? 'No request matches the filter.' : 'The app\'s requests appear here (URLSession through the browser\'s fetch). Nothing is sent unless the app asks.'));
    rows.replaceChildren(...nodes); updateCount();
    renderDetails();
  };
  const schedule = () => {
    updateCount();
    if (details) renderDetails();
    if (!isPanelOpen(root)) { dirty = true; return; }
    if (!raf) raf = scheduleFrame(renderNow);
  };
  root?.addEventListener?.('toggle', () => { if (root.open && dirty) renderNow(); });
  filter.addEventListener('input', renderNow); category.addEventListener('change', renderNow); q('.netlog-clear').addEventListener('click', () => { entries = []; renderNow(); });
  renderNow();
  // an entry with an id that is already listed updates it (a request is sent at its start, then again with its status, size and end)
  return { push(entry) { const at = entry.id !== undefined ? entries.findIndex((x) => x.id === entry.id && x.run === entry.run) : -1; if (at >= 0) entries[at] = { ...entries[at], ...entry }; else { entries.push(entry); if (entries.length > 500) entries = entries.slice(-500); } schedule(); }, clear() { entries = []; renderNow(); }, get entries() { return entries; } };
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

// ------------------------------------------------------------------------------------------------------------ code explorer & debugger
export { parseBreakpointSpec, createCodeBrowser as createCodePanel } from './code-browser.mjs?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';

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
