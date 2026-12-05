// The Layout tab: the UIKit view hierarchy of the running app, read from the app's memory by the binary engine's read-only query `viewTree`
// (runtime/macho/plugin-queries.js readViewTree: every UIWindow on the heap, each view's _subviews, its layer's geometry, its text, the controller
// whose view it is). Nothing runs in the app to make it. Every state where there is no tree says why by name: no app, an engine without the
// query, an app that has ended, no UIWindow in memory (a SwiftUI App drawn by the lab's SwiftUI host has none), a scan that stopped at its budget,
// a query error. Hovering a row outlines the view on the device.

const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
const SWIFTUI_HOST = /Hosting(View|Controller)|_UIHostingView/;

/**
 * Walks the paged `viewTree` query until the heap scan is done (or `maxPages`): { windows, scan: { scanned, done, pages, ms, reused }, truncated }.
 * `known`: window handles of an earlier full scan, read again without scanning; when one is no longer a live window the heap is scanned again.
 */
export async function fetchViewTree(query, { maxPages = 60, budgetMs = 120, known = null, onPage = null } = {}) {
  if (known?.length) {
    const r = await query('viewTree', { windows: known }); const v = r?.value ?? r;
    if (!v.stale) return { windows: v.windows ?? [], scan: { scanned: 0, done: true, pages: 1, ms: v.scan?.ms ?? 0, reused: true }, truncated: !!v.truncated };
  }
  const windows = []; let after = 0, scanned = 0, ms = 0, truncated = false, pages = 0, done = false;
  while (pages < maxPages) {
    const r = await query('viewTree', { after, budgetMs });
    const v = r?.value ?? r; pages++;
    windows.push(...(v.windows ?? [])); scanned += v.scan?.scanned ?? 0; ms += v.scan?.ms ?? 0; truncated ||= !!v.truncated;
    onPage?.({ pages, scanned, windows: windows.length });
    if (v.scan?.done || v.scan?.next == null) { done = true; break; }
    after = v.scan.next;
  }
  return { windows, scan: { scanned, done, pages, ms, reused: false }, truncated };
}

/** Counts the nodes of a tree list. */
export const countViews = (nodes) => nodes.reduce((n, x) => n + 1 + countViews(x.children ?? []), 0);

export function createLayoutPanel({ root, getEngine, getScreen = () => null, autoRefreshMs = 1000 }) {
  const body = root.querySelector('.ci-body'), count = root.querySelector('.ci-count');
  const bar = el('div', 'logcat-bar ci-bar');
  const refreshBtn = el('button', '', 'Refresh'); refreshBtn.type = 'button'; refreshBtn.className = 'ci-refresh';
  const filter = el('input', 'ci-filter'); filter.type = 'search'; filter.placeholder = 'Filter by class, controller or text'; filter.setAttribute('aria-label', 'Filter views');
  const showHidden = el('label', 'logcat-auto'); const hiddenBox = el('input'); hiddenBox.type = 'checkbox'; hiddenBox.checked = true; showHidden.append(hiddenBox, ' Hidden views');
  bar.append(refreshBtn, filter, showHidden);
  body.before(bar);
  let running = false, ended = false, tree = null, error = null, busy = false, pending = false, lastAt = 0, timer = 0, highlight = null, known = null, scanInfo = null, progress = null;

  const note = (text) => el('p', 'cp-note ci-status', text);
  const setCount = (text) => { count.textContent = text; };
  const clearHighlight = () => { highlight?.remove(); highlight = null; };
  function showHighlight(abs) {
    clearHighlight();
    const s = getScreen(); if (!s?.canvas || !abs || !s.width) return;
    const r = s.canvas.getBoundingClientRect(), k = r.width / s.width;
    highlight = el('div', 'ci-highlight'); highlight.style.position = 'fixed';
    Object.assign(highlight.style, { left: `${r.left + abs[0] * k}px`, top: `${r.top + abs[1] * k}px`, width: `${Math.max(1, abs[2] * k)}px`, height: `${Math.max(1, abs[3] * k)}px` });
    document.body.append(highlight);
  }
  const matches = (n, needle) => !needle || [n.className, n.controller, n.text].some((x) => x && x.toLowerCase().includes(needle));
  const anyMatch = (n, needle) => matches(n, needle) || (n.children ?? []).some((c) => anyMatch(c, needle));
  function rowOf(n, abs) {
    const row = el('div', 'ci-row ci-view'); row.tabIndex = 0;
    row.append(el('span', 'ci-class', n.className));
    if (n.controller) row.append(' ', el('span', 'ci-vc', `‹${n.controller}›`));
    row.append(' ', el('span', 'ci-frame', n.frame ? `(${n.frame.map(fmt).join(', ')})` : '(frame not readable)'));
    if (n.hidden) row.append(' ', el('span', 'ci-flag', 'hidden'));
    if (n.alpha !== undefined && n.alpha !== 1) row.append(' ', el('span', 'ci-flag', `alpha ${fmt(n.alpha)}`));
    if (n.text) row.append(' ', el('span', 'ci-text', `"${n.text}"`));
    const notes = [n.note, SWIFTUI_HOST.test(`${n.className} ${n.controller ?? ''}`) ? 'hosts SwiftUI content: its SwiftUI views are not UIViews and are not listed here' : null,
      n.childCount > (n.children?.length ?? 0) ? `${n.childCount - (n.children?.length ?? 0)} of ${n.childCount} subviews not read` : null].filter(Boolean);
    if (notes.length) row.append(' ', el('span', 'ci-note', `— ${notes.join('; ')}`));
    row.title = n.handle ?? '';
    if (abs) { row.addEventListener('mouseenter', () => showHighlight(abs)); row.addEventListener('focus', () => showHighlight(abs)); row.addEventListener('mouseleave', clearHighlight); row.addEventListener('blur', clearHighlight); }
    return row;
  }
  function renderNode(n, parentAbs, depth, needle) {
    if (!hiddenBox.checked && n.hidden) return null;
    if (needle && !anyMatch(n, needle)) return null;
    const abs = n.frame && parentAbs ? [parentAbs[0] + n.frame[0] - (parentAbs[4] ?? 0), parentAbs[1] + n.frame[1] - (parentAbs[5] ?? 0), n.frame[2], n.frame[3], n.boundsOrigin?.[0] ?? 0, n.boundsOrigin?.[1] ?? 0] : null;
    const kids = (n.children ?? []).map((c) => renderNode(c, abs, depth + 1, needle)).filter(Boolean);
    if (!kids.length) { const leaf = el('div', 'ci-leaf'); leaf.append(rowOf(n, abs)); return leaf; }
    const d = el('details', 'ci-node'); d.open = depth < 6 || !!needle;
    const s = el('summary'); s.append(rowOf(n, abs)); d.append(s, ...kids);
    return d;
  }
  function render() {
    clearHighlight();
    const engine = getEngine();
    if (error) { body.replaceChildren(note(error)); setCount('error'); return; }
    if (!engine) { body.replaceChildren(note('Open and run an app to see its view hierarchy: the tree is read from the running app\'s memory.')); setCount(ended ? 'ended' : 'no app'); return; }
    if (typeof engine.pluginQuery !== 'function') { body.replaceChildren(note('This engine has no view hierarchy reader: the tree is read by the binary engine (the development engine draws a SwiftUI module without UIKit views).')); setCount('n/a'); return; }
    if (!running) { body.replaceChildren(note(ended ? 'The app has ended: there is no view hierarchy to read. Run it again to see it.' : 'Run the app to see its view hierarchy: the tree is read from the running app\'s memory.')); setCount(ended ? 'ended' : 'not running'); return; }
    if (!tree) {
      body.replaceChildren(note(!busy ? 'Open this tab or press Refresh to read the view hierarchy.' : progress ? `Scanning the app's heap for its UIWindows: ${progress.scanned} blocks so far, ${progress.windows} window${progress.windows === 1 ? '' : 's'} found (the scan runs in short slices between the app's own work; Controls › Extensions › Plugin power gives it more time)…` : 'Reading the view hierarchy from the app\'s memory…'));
      setCount(busy ? 'reading' : 'ready'); return;
    }
    const parts = [];
    const n = countViews(tree.windows);
    if (!tree.windows.length) {
      parts.push(note(tree.scan.done
        ? `No UIWindow was found in the app's memory (all ${tree.scan.scanned} heap blocks scanned). A SwiftUI App runs on the lab's SwiftUI host without UIKit windows: its SwiftUI view graph is not shown here yet. A UIKit app that has not made its window visible yet has none either.`
        : `No UIWindow found in the first ${tree.scan.scanned} heap blocks: the scan stopped after ${tree.scan.pages} pages (its budget) before the end of the heap. Press Refresh to read again.`));
    } else {
      const scan = tree.scan.reused && scanInfo ? `the windows of the last heap scan (${scanInfo.scanned} blocks) read again in ${tree.scan.ms} ms; Refresh scans again` : `${tree.scan.scanned} heap blocks scanned in ${tree.scan.ms} ms`;
      parts.push(note(`${tree.windows.length} window${tree.windows.length === 1 ? '' : 's'}, ${n} view${n === 1 ? '' : 's'}, read from the app's memory (${scan})${tree.scan.done ? '' : `; the heap scan stopped at its budget: windows after block ${tree.scan.scanned} are not listed`}${tree.truncated ? '; the tree was cut at its node or depth limit' : ''}. Frames are in the superview's coordinates (points), the layer's transform is not applied. Hover a row to outline the view.`));
      const needle = filter.value.trim().toLowerCase();
      const order = [...tree.windows].sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden) || (a.level ?? 0) - (b.level ?? 0));
      const wrap = el('div', 'ci-tree');
      for (const w of order) { const x = renderNode(w, [0, 0, 0, 0, 0, 0], 0, needle); if (x) wrap.append(x); }
      if (!wrap.childElementCount) wrap.append(note(`No view matches "${filter.value.trim()}".`));
      parts.push(wrap);
    }
    body.replaceChildren(...parts);
    setCount(`${n} view${n === 1 ? '' : 's'}`);
  }
  async function refresh({ full = false } = {}) {
    const engine = getEngine();
    if (!root.open || !engine || typeof engine.pluginQuery !== 'function' || !running) { render(); return; }
    if (busy) { pending = true; return; }
    busy = true; error = null; if (!tree) render();
    try {
      progress = null;
      tree = await fetchViewTree((q, a) => engine.pluginQuery(q, a), { known: full ? null : known, onPage: (p) => { progress = p; if (!tree) render(); } });
      if (!tree.scan.reused) { scanInfo = tree.scan; known = tree.scan.done ? tree.windows.map((w) => w.handle) : null; }   // a complete scan's windows are read again directly until one goes away
    }
    catch (e) {
      tree = null; known = null;
      error = e?.code === 'no-app' ? null : `The view hierarchy could not be read: ${e?.message ?? e}${e?.code ? ` (${e.code})` : ''}`;
      if (e?.code === 'no-app') { running = false; }
    }
    busy = false; lastAt = performance.now(); render();
    if (pending) { pending = false; schedule(); }
  }
  function schedule() {
    if (!root.open || !running || timer) return;
    const wait = Math.max(0, autoRefreshMs - (performance.now() - lastAt));
    timer = setTimeout(() => { timer = 0; refresh(); }, wait);
  }
  refreshBtn.addEventListener('click', () => refresh({ full: true }));
  filter.addEventListener('input', () => render()); hiddenBox.addEventListener('change', () => render());
  root.addEventListener('toggle', () => { if (root.open) refresh(); else clearHighlight(); });
  render();
  return {
    setRunning(v) { running = !!v; known = null; scanInfo = null; if (running) { ended = false; tree = null; error = null; } else { ended = true; } clearTimeout(timer); timer = 0; render(); if (running && root.open) refresh(); },
    setApp() { running = false; ended = false; tree = null; error = null; known = null; scanInfo = null; render(); },
    frameArrived() { if (root.open && running) schedule(); },
    refresh,
    get tree() { return tree; },
  };
}
