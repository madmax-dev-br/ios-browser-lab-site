// The Layout tab: the UIKit view hierarchy of the running app, read from the app's memory by the binary engine's read-only query `viewTree`
// (runtime/macho/plugin-queries.js readViewTree: every UIWindow on the heap, each view's _subviews, its layer's geometry, its text, the controller
// whose view it is). Nothing runs in the app to make it. Every state where there is no tree says why by name: no app, an engine without the
// query, an app that has ended, no UIWindow in memory (a SwiftUI App drawn by the lab's SwiftUI host has none), a scan that stopped at its budget,
// a query error. Hovering a row outlines the view on the device.
import { decodeFrameInPlace } from './engines/source-dev/host/frame-codec.mjs?b=66ef716e15b9eac8adf8576e8c30842ab3ee1f56';

const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
const r2 = (v) => Math.round(v * 100) / 100;
const SWIFTUI_HOST = /Hosting(View|Controller)|_UIHostingView|_LabHosting/;
const LEAF_KINDS = new Set(['text', 'rect', 'roundedRect', 'rrect', 'ellipse', 'image', 'symbolPlaceholder', 'bitmap', 'path', 'stroke']);

function pathBox(d) {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (let i = 0; i < d.length;) {
    const n = d[i] === 0 || d[i] === 1 ? 2 : d[i] === 2 ? 4 : d[i] === 3 ? 6 : 0;
    for (let k = 0; k < n; k += 2) { const x = d[i + 1 + k], y = d[i + 2 + k]; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
    i += 1 + n;
  }
  return Number.isFinite(l) ? { x: l, y: t, w: r - l, h: b - t } : null;
}

const mapBox = (box, t) => {
  if (!Array.isArray(t) || !t.length) return { left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h };
  const [a = 1, b = 0, cc = 0, d = 1, tx = 0, ty = 0] = t;
  const xs = [], ys = [];
  for (const [px, py] of [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) {
    xs.push(a * px + cc * py + tx); ys.push(b * px + d * py + ty);
  }
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
};

const clipBox = (bounds, clip) => {
  if (!clip) return bounds;
  const left = Math.max(bounds.left, clip.left), top = Math.max(bounds.top, clip.top);
  const right = Math.min(bounds.right, clip.right), bottom = Math.min(bounds.bottom, clip.bottom);
  return (right > left && bottom > top) ? { left, top, right, bottom } : null;
};

const containsRect = (outer, inner, tol = 2) => (
  inner[0] >= outer[0] - tol && inner[1] >= outer[1] - tol &&
  inner[0] + inner[2] <= outer[0] + outer[2] + tol &&
  inner[1] + inner[3] <= outer[1] + outer[3] + tol &&
  (outer[2] * outer[3] > inner[2] * inner[3] + 16)
);

/**
 * Builds a structured component hierarchy from the active frame's draw list (`frame.commands`), optionally clipped
 * to a screen rectangle `region` (`[x, y, w, h]`, e.g., a SwiftUI hosting view's screen rect). Groups clip scopes,
 * layers, and enclosing container shapes (`RoundedRect` / `Rect` cards/pills) around the inner texts, images, and symbols.
 */
export function renderedHierarchyOf(frame, region = null, maxNodes = 800) {
  decodeFrameInPlace(frame);
  const cmds = frame?.commands;
  if (!Array.isArray(cmds) || !cmds.length) return [];
  const root = { children: [] };
  const scopes = [{ node: root, clip: region ? { left: region[0], top: region[1], right: region[0] + region[2], bottom: region[1] + region[3] } : null }];
  const saved = [], layers = [];
  let total = 0;

  const pushNode = (n) => {
    total++;
    const top = scopes[scopes.length - 1].node;
    // Drop transparent/blank full-screen backdrop fills at root if unneeded? Keep real rects, and nest inside an enclosing background card in the same scope when appropriate.
    top.children.push(n);
  };

  for (let i = 0; i < cmds.length && total < maxNodes; i++) {
    const c = cmds[i]; if (!c) continue;
    if (c.kind === 'save') { saved.push(scopes.length); continue; }
    if (c.kind === 'restore') {
      if (saved.length) {
        const target = saved.pop();
        while (scopes.length > target) scopes.pop();
      }
      continue;
    }
    if (c.kind === 'layer') {
      layers.push({ depth: saved.length, scopeLen: scopes.length });
      const hasBox = [c.x, c.y, c.w, c.h].every(Number.isFinite) && c.w > 0 && c.h > 0;
      const b = hasBox ? clipBox(mapBox({ x: c.x, y: c.y, w: c.w, h: c.h }, c.transform), scopes[scopes.length - 1].clip) : null;
      if (hasBox && !b) {
        scopes.push({ node: { children: [] }, clip: { left: 0, top: 0, right: 0, bottom: 0 }, skip: true });
        continue;
      }
      const rect = b ? [r2(b.left), r2(b.top), r2(b.right - b.left), r2(b.bottom - b.top)] : null;
      const node = { kind: 'rendered', className: 'Layer', screenFrame: rect, alpha: c.alpha !== undefined ? r2(c.alpha) : 1, children: [] };
      pushNode(node);
      scopes.push({ node, clip: b ?? scopes[scopes.length - 1].clip });
      continue;
    }
    if (c.kind === 'endLayer') {
      const l = layers.pop();
      if (l) {
        while (scopes.length > l.scopeLen) scopes.pop();
        saved.length = Math.min(saved.length, l.depth);
      }
      continue;
    }
    if (c.kind === 'clip') {
      const box = Array.isArray(c.d) ? pathBox(c.d) : null;
      if (!box) continue;
      const curClip = scopes[scopes.length - 1].clip;
      const b = clipBox(mapBox(box, c.transform), curClip);
      if (!b) {
        scopes.push({ node: { children: [] }, clip: { left: 0, top: 0, right: 0, bottom: 0 }, skip: true });
        continue;
      }
      const rect = [r2(b.left), r2(b.top), r2(b.right - b.left), r2(b.bottom - b.top)];
      const node = { kind: 'rendered', className: 'ClipGroup', screenFrame: rect, children: [] };
      pushNode(node);
      scopes.push({ node, clip: b });
      continue;
    }
    if (scopes[scopes.length - 1].skip || !LEAF_KINDS.has(c.kind)) continue;
    let box;
    if (c.kind === 'text') box = { x: c.x, y: c.y - (c.ascent ?? c.size ?? 15), w: c.w, h: (c.ascent ?? c.size ?? 15) + (c.descent ?? 0) };
    else if (Array.isArray(c.d)) box = pathBox(c.d);
    else box = { x: c.x, y: c.y, w: c.w, h: c.h };
    if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) continue;
    const mapped = mapBox(box, c.transform);
    const b = clipBox(mapped, scopes[scopes.length - 1].clip);
    if (!b || !(b.right - b.left > 0.1) || !(b.bottom - b.top > 0.1)) continue;
    const rect = [r2(b.left), r2(b.top), r2(b.right - b.left), r2(b.bottom - b.top)];
    let className = c.kind === 'text' ? 'Text' : c.kind === 'symbolPlaceholder' ? 'Symbol' : c.kind === 'image' ? 'Image' : c.kind === 'bitmap' ? 'Bitmap' : c.kind === 'roundedRect' ? 'RoundedRect' : c.kind === 'ellipse' ? 'Circle/Ellipse' : c.kind === 'rect' ? 'Rect' : c.kind === 'stroke' ? 'Stroke' : 'Shape';
    const node = {
      kind: 'rendered',
      className,
      screenFrame: rect,
      ...(c.kind === 'text' && typeof c.text === 'string' ? { text: c.text } : {}),
      ...((c.kind === 'image' || c.kind === 'symbolPlaceholder') && c.name ? { imageName: String(c.name), isSymbol: c.kind === 'symbolPlaceholder' } : {}),
      ...(c.accessibilityLabel ? { detail: String(c.accessibilityLabel) } : {}),
      ...((c.testTag ?? c.accessibilityIdentifier) ? { detail: `#${c.testTag ?? c.accessibilityIdentifier}` } : {}),
      alpha: c.opacity !== undefined && c.opacity !== 1 ? r2(c.opacity) : 1,
      children: [],
    };
    pushNode(node);
  }

  // Collapse empty wrapper layers/clips & nest sibling leaves inside preceding enclosing card/container shapes
  function organize(list) {
    const out = [];
    for (const item of list) {
      item.children = organize(item.children);
      if ((item.className === 'Layer' || item.className === 'ClipGroup') && item.children.length === 0) continue;
      if ((item.className === 'Layer' || item.className === 'ClipGroup') && item.children.length === 1 && !item.screenFrame) {
        out.push(item.children[0]);
        continue;
      }
      // Check if the previous sibling in `out` is an enclosing background shape (card/pill/panel)
      const prev = out[out.length - 1];
      if (prev && prev.screenFrame && item.screenFrame &&
          (prev.className === 'RoundedRect' || prev.className === 'Rect' || prev.className === 'ClipGroup' || prev.className === 'Layer') &&
          containsRect(prev.screenFrame, item.screenFrame)) {
        prev.children.push(item);
      } else {
        out.push(item);
      }
    }
    return out;
  }
  return organize(root.children);
}

/** Count all nodes in a rendered element tree. */
export const countRendered = (nodes) => nodes.reduce((n, x) => n + 1 + countRendered(x.children ?? []), 0);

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

export function createLayoutPanel({ root, getEngine, getScreen = () => null, getFrame = () => null, autoRefreshMs = 1000 }) {
  const body = root.querySelector('.ci-body'), count = root.querySelector('.ci-count');
  const bar = el('div', 'logcat-bar ci-bar');
  const refreshBtn = el('button', '', 'Refresh'); refreshBtn.type = 'button'; refreshBtn.className = 'ci-refresh';
  const filter = el('input', 'ci-filter'); filter.type = 'search'; filter.placeholder = 'Filter by class, controller, text or element'; filter.setAttribute('aria-label', 'Filter views');
  const showHidden = el('label', 'logcat-auto'); const hiddenBox = el('input'); hiddenBox.type = 'checkbox'; hiddenBox.checked = true; showHidden.append(hiddenBox, ' Hidden views');
  const showInner = el('label', 'logcat-auto'); const innerBox = el('input'); innerBox.type = 'checkbox'; innerBox.checked = true; showInner.append(innerBox, ' Inner elements');
  bar.append(refreshBtn, filter, showHidden, showInner);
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
  const nodeAbs = (n, parentAbs) => {
    if (n.screenFrame) return [n.screenFrame[0], n.screenFrame[1], n.screenFrame[2], n.screenFrame[3], 0, 0];
    return n.frame && parentAbs ? [parentAbs[0] + n.frame[0] - (parentAbs[4] ?? 0), parentAbs[1] + n.frame[1] - (parentAbs[5] ?? 0), n.frame[2], n.frame[3], n.boundsOrigin?.[0] ?? 0, n.boundsOrigin?.[1] ?? 0] : null;
  };
  const matches = (n, needle) => !needle || [n.className, n.controller, n.text, n.imageName, n.detail].some((x) => x && String(x).toLowerCase().includes(needle));
  function childrenOf(n, abs, renderedFor) {
    const out = [...(n.children ?? [])];
    if (!innerBox.checked) return out;
    if (n.subitems?.length) out.push(...n.subitems);
    if (n.kind !== 'rendered' && SWIFTUI_HOST.test(`${n.className} ${n.controller ?? ''}`) && abs) {
      for (const rn of renderedFor(abs)) {
        out.push({ ...rn, frame: rn.screenFrame ? [r2(rn.screenFrame[0] - abs[0]), r2(rn.screenFrame[1] - abs[1]), rn.screenFrame[2], rn.screenFrame[3]] : null });
      }
    }
    return out;
  }
  function anyMatch(n, needle, abs, renderedFor) {
    if (matches(n, needle)) return true;
    for (const c of childrenOf(n, abs, renderedFor)) {
      if (anyMatch(c, needle, nodeAbs(c, abs), renderedFor)) return true;
    }
    return false;
  }
  function rowOf(n, abs) {
    const row = el('div', 'ci-row ci-view'); row.tabIndex = 0;
    row.append(el('span', 'ci-class', n.className));
    if (n.kind && n.kind !== 'rendered') row.append(' ', el('span', 'ci-flag', n.kind));
    if (n.controller) row.append(' ', el('span', 'ci-vc', `‹${n.controller}›`));
    const shownFrame = n.frame ?? n.screenFrame;
    row.append(' ', el('span', 'ci-frame', shownFrame ? `(${shownFrame.map(fmt).join(', ')})` : '(frame not readable)'));
    if (n.hidden) row.append(' ', el('span', 'ci-flag', 'hidden'));
    if (n.alpha !== undefined && n.alpha !== 1) row.append(' ', el('span', 'ci-flag', `alpha ${fmt(n.alpha)}`));
    if (n.detail) row.append(' ', el('span', 'ci-flag', n.detail));
    if (n.text) row.append(' ', el('span', 'ci-text', `"${n.text}"`));
    if (n.imageName) row.append(' ', el('span', 'ci-text', `${n.isSymbol ? 'Symbol' : 'Image'} "${n.imageName}"`));
    const showSwiftUiNote = SWIFTUI_HOST.test(`${n.className} ${n.controller ?? ''}`) && (!innerBox.checked || !abs || !getFrame()?.commands?.length);
    const notes = [n.note, showSwiftUiNote ? 'hosts SwiftUI content: no rendered SwiftUI frame captured yet' : null,
      n.childCount > (n.children?.length ?? 0) ? `${n.childCount - (n.children?.length ?? 0)} of ${n.childCount} subviews not read` : null].filter(Boolean);
    if (notes.length) row.append(' ', el('span', 'ci-note', `— ${notes.join('; ')}`));
    row.title = n.handle ?? '';
    if (abs) { row.addEventListener('mouseenter', () => showHighlight(abs)); row.addEventListener('focus', () => showHighlight(abs)); row.addEventListener('mouseleave', clearHighlight); row.addEventListener('blur', clearHighlight); }
    return row;
  }
  function renderNode(n, parentAbs, depth, needle, renderedFor) {
    if (!hiddenBox.checked && n.hidden) return null;
    const abs = nodeAbs(n, parentAbs);
    if (needle && !anyMatch(n, needle, abs, renderedFor)) return null;
    const kids = childrenOf(n, abs, renderedFor).map((c) => renderNode(c, abs, depth + 1, needle, renderedFor)).filter(Boolean);
    if (!kids.length) { const leaf = el('div', 'ci-leaf'); leaf.append(rowOf(n, abs)); return leaf; }
    const d = el('details', 'ci-node'); d.open = depth < 10 || !!needle;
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
    const frame = getFrame();
    const renderedCache = new Map();
    const renderedFor = (region) => {
      const key = region ? region.slice(0, 4).join(',') : 'root';
      if (!renderedCache.has(key)) renderedCache.set(key, renderedHierarchyOf(frame, region ? region.slice(0, 4) : null));
      return renderedCache.get(key);
    };
    const parts = [];
    const n = countViews(tree.windows);
    const needle = filter.value.trim().toLowerCase();
    let countLabel = `${n} view${n === 1 ? '' : 's'}`;
    if (!tree.windows.length) {
      const rendered = innerBox.checked ? renderedFor(null) : [];
      parts.push(note(tree.scan.done
        ? `No UIWindow was found in the app's memory (all ${tree.scan.scanned} heap blocks scanned). A SwiftUI App runs on the lab's SwiftUI host without UIKit windows: its SwiftUI view graph is not shown here yet. A UIKit app that has not made its window visible yet has none either.`
        : `No UIWindow found in the first ${tree.scan.scanned} heap blocks: the scan stopped after ${tree.scan.pages} pages (its budget) before the end of the heap. Press Refresh to read again.`));
      if (rendered.length) {
        const rc = countRendered(rendered);
        countLabel = `${rc} element${rc === 1 ? '' : 's'}`;
        parts.push(note(`${rc} rendered element${rc === 1 ? '' : 's'} from the SwiftUI frame (${frame?.commands?.length ?? 0} draw commands). Hover a row to outline the element.`));
        const wrap = el('div', 'ci-tree');
        for (const r of rendered) { const x = renderNode(r, [0, 0, 0, 0, 0, 0], 0, needle, renderedFor); if (x) wrap.append(x); }
        if (!wrap.childElementCount) wrap.append(note(`No element matches "${filter.value.trim()}".`));
        parts.push(wrap);
      }
    } else {
      const scan = tree.scan.reused && scanInfo ? `the windows of the last heap scan (${scanInfo.scanned} blocks) read again in ${tree.scan.ms} ms; Refresh scans again` : `${tree.scan.scanned} heap blocks scanned in ${tree.scan.ms} ms`;
      parts.push(note(`${tree.windows.length} window${tree.windows.length === 1 ? '' : 's'}, ${n} view${n === 1 ? '' : 's'}, read from the app's memory (${scan})${tree.scan.done ? '' : `; the heap scan stopped at its budget: windows after block ${tree.scan.scanned} are not listed`}${tree.truncated ? '; the tree was cut at its node or depth limit' : ''}. Frames are in the superview's coordinates (points), the layer's transform is not applied. Hover a row to outline the view.`));
      const order = [...tree.windows].sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden) || (a.level ?? 0) - (b.level ?? 0));
      const wrap = el('div', 'ci-tree');
      for (const w of order) { const x = renderNode(w, [0, 0, 0, 0, 0, 0], 0, needle, renderedFor); if (x) wrap.append(x); }
      if (!wrap.childElementCount) wrap.append(note(`No view matches "${filter.value.trim()}".`));
      parts.push(wrap);
    }
    body.replaceChildren(...parts);
    setCount(countLabel);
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
  filter.addEventListener('input', () => render()); hiddenBox.addEventListener('change', () => render()); innerBox.addEventListener('change', () => render());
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
