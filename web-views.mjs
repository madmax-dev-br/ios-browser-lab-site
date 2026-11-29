// WKWebView and SFSafariViewController in the page (owner decision of 2026-11-27, root CLAUDE.md; contract: ../../uikit/NEEDED-FROM-OWNERS.md "lab-ui (the page): web views").
// WebKit and JavaScriptCore are not built into the lab: a web view is the page's own browser, an <iframe> placed where the view is (the rectangle the engine gives, in points
// from the window's origin, tracked at every `frame` op; hidden removes it from view), above the canvas, clipped by the screen. It is sandboxed WITHOUT allow-same-origin, so
// what it shows cannot reach the lab's page, and the lab ships no JavaScript engine. Everything an iframe cannot do is reported by name, never answered:
//   - script bridges: evaluateJavaScript:, script message handlers and user scripts (the engine reports them; nothing arrives from the frame);
//   - cookies shared with the app (the frame's cookies are the browser's own, partitioned; the engine answers none);
//   - content the host refuses to frame (X-Frame-Options, CSP frame-ancestors) and network errors inside the frame: the browser shows its own error page in the frame and a cross-origin
//     frame gives the page only `load`, so these are indistinguishable from a page that loaded: reported as finished, said so in the diagnostics summary;
//   - the frame's title (cross-origin: unreadable; an HTML string's own <title> is read from the string), its in-frame navigation (a link the user follows inside it is not seen),
//     so back/forward walk the loads the APP made;
//   - the lab's own views painted over a web view (`covers`, rectangles in screen points sent with every frame op): the iframe is clipped (clip-path) around them, so the canvas shows through and
//     a click there reaches the canvas, not the frame;
//   - schemes other than http, https, about, data (custom URL schemes, file:) fail at once by name; a load the device's network settings would refuse (Controls › Network:
//     offline, allowed hosts, blocked calls, endpoint mocks) fails by name before anything is requested.
// Redirect hosts (Controls › Network) apply as they do to URLSession: the frame loads the target, the app is told the URL it asked for. Each load is one Network panel entry (web view).
// The requests the framed page itself makes are the browser's and are not listed.
import { parseRedirects } from './engines/binary/net-transport.mjs?b=71aad7d1630a5e2b8baccf6dbf2f2d1a26c872b4';
import { compile, matchBlock, matchMock, label } from './net-rules.mjs?b=71aad7d1630a5e2b8baccf6dbf2f2d1a26c872b4';

export const SANDBOX = 'allow-scripts allow-forms allow-popups';
const LOAD_TIMEOUT_MS = 30000;

/** The clip-path that keeps an iframe of size w x h under the lab-drawn views `covers` (rectangles in the iframe's own coordinates): the visible area as disjoint rectangles of a
 *  grid cut at every cover edge, all in one path (non-zero rule, same orientation), so overlapping covers need no special care. Clicks on a clipped-away part reach the canvas. */
export function clipPathFor(w, h, covers) {
  const cs = (covers ?? []).map((c) => ({ x0: Math.max(0, c.x), y0: Math.max(0, c.y), x1: Math.min(w, c.x + c.w), y1: Math.min(h, c.y + c.h) })).filter((c) => c.x1 > c.x0 && c.y1 > c.y0);
  if (!cs.length) return '';
  const xs = [...new Set([0, w, ...cs.flatMap((c) => [c.x0, c.x1])])].sort((a, b) => a - b), ys = [...new Set([0, h, ...cs.flatMap((c) => [c.y0, c.y1])])].sort((a, b) => a - b);
  let d = '';
  for (let j = 0; j < ys.length - 1; j++) {
    let start = null;
    for (let i = 0; i < xs.length - 1; i++) {
      const covered = cs.some((c) => xs[i] >= c.x0 && xs[i + 1] <= c.x1 && ys[j] >= c.y0 && ys[j + 1] <= c.y1);
      if (!covered && start === null) start = xs[i];
      if ((covered || i === xs.length - 2) && start !== null) { const end = covered ? xs[i] : xs[i + 1]; if (end > start) d += `M${start} ${ys[j]}H${end}V${ys[j + 1]}H${start}Z`; start = null; }
    }
  }
  return d ? `path("${d}")` : 'polygon(0 0, 0 0, 0 0)';   // everything covered: nothing of the frame remains
}

/** Creates the web view layer. `container` is the screen's content element (points = CSS px); `getSettings()` the network settings; `report(msg)` posts { id, code, url, title, error } to the engine;
 *  `note(line)` the trace; `log(entry)` the Network panel; `openRequest(url, from)` shows the app's open-URL request to the user. */
export function createWebViews({ container, getSettings = () => ({}), report = () => {}, note = () => {}, log = () => {}, now = () => performance.now() }) {
  const views = new Map(), summary = [];   // id -> view; summary: what the diagnostics summary says per view created (kept after close)
  let netCount = 0;
  const place = (v, r) => {
    if (!r) return; v.rect = { ...v.rect, ...r, covers: r.covers ?? [] };
    const s = v.el.style; s.left = `${v.rect.x}px`; s.top = `${v.rect.y}px`; s.width = `${v.rect.w}px`; s.height = `${v.rect.h}px`; v.el.hidden = !!v.rect.hidden;
    const covers = (v.rect.covers ?? []).map((c) => ({ x: c.x - v.rect.x, y: c.y - v.rect.y, w: c.w, h: c.h })), clip = clipPathFor(v.rect.w, v.rect.h, covers);   // covers arrive in screen points
    s.clipPath = clip; v.el.dataset.covers = String(covers.length);
  };
  const fail = (v, url, error, why) => { v.loading = false; clearTimeout(v.timer); report({ id: v.id, code: 'fail', url, error }); v.sum.failures.push(`${url}: ${why ?? error}`); note(`web view (iframe) #${v.id}: ${url} failed: ${why ?? error}`); };
  const gate = (url) => {   // what the device's network settings (Controls › Network) say about a request; null when it may go
    const s = getSettings() ?? {}, u = (() => { try { return new URL(url); } catch { return null; } })();
    if (!u) return { why: 'the URL could not be parsed', error: 'bad URL' };
    if (u.protocol === 'about:' || u.protocol === 'data:') return null;
    if (!/^https?:$/.test(u.protocol)) return { why: `${u.protocol} is not carried by a browser frame (custom URL schemes and file URLs are not supported by the lab's web views)`, error: 'unsupported URL' };
    const rules = compile({ mocks: s.mocks ?? [], blocks: s.blocks ?? [] }), block = matchBlock(rules, u, 'GET');
    if (block) return { why: `blocked by you (Controls › Network › Blocked calls: ${label(block)}): not loaded`, error: 'blocked', blockedBy: label(block) };
    const mock = matchMock(rules, u, 'GET', '');
    if (mock) return { why: `an Endpoint mock (${label(mock)}) cannot answer an iframe: the page would have to be served by the lab; not loaded`, error: 'mocked', mockedBy: label(mock) };
    if (s.connectivity === 'offline') return { why: 'the device has no connection (Controls › Network › Connectivity): not loaded', error: 'The Internet connection appears to be offline.' };
    const host = u.hostname.toLowerCase();
    if (s.allowAll === false && !String(s.hosts ?? '').split(/[\s,]+/).filter(Boolean).some((h) => (h.startsWith('*.') ? host.endsWith(h.slice(1)) || host === h.slice(2) : host === h.toLowerCase()))) return { why: `${host} is not in Allowed network hosts (Controls › Network): not loaded`, error: 'The Internet connection appears to be offline.' };
    return null;
  };
  // the document of an app file is served by the lab: what it loads besides its own files is the browser's request like any framed page's (Controls › Network applies to the load, not to those
  // requests), so remote sources follow the device's connectivity and allowed hosts: offline allows none; a form can submit nowhere; its files arrive as data: URLs
  const appFileCsp = () => {
    const s = getSettings() ?? {}, hosts = String(s.hosts ?? '').split(/[\s,]+/).filter(Boolean).filter((h) => /^[\w.*-]+$/.test(h)).map((h) => `https://${h} http://${h}`).join(' ');
    const remote = s.connectivity === 'offline' ? '' : s.allowAll === false ? hosts : 'http: https:';
    return `<meta http-equiv="Content-Security-Policy" content="default-src data: 'unsafe-inline' 'unsafe-eval' ${remote}; form-action 'none'; base-uri 'none'">`;
  };
  const navigate = (v, spec, { push = true } = {}) => {   // spec: { url } or { html, baseURL }
    clearTimeout(v.timer); v.token = (v.token ?? 0) + 1; const token = v.token;
    const asked = spec.url ?? spec.appFile?.url ?? (spec.baseURL || 'about:blank'), entry = { id: `web-${v.id}-${++netCount}`, method: 'GET', url: asked, status: null, size: 0, done: false, webView: true, note: spec.appFile ? `web view (iframe, app file) #${v.id}: the app's own file, served from its bundle files by the lab (${spec.appFile.served?.length ?? 0} files inside the read access ${spec.appFile.readAccess ?? 'none'}), shown in a sandboxed frame; nothing is requested for it` : `web view (iframe) #${v.id}: the page's own browser loads it in a sandboxed frame` };
    report({ id: v.id, code: 'start', url: asked });
    if (push) { v.history = v.history.slice(0, v.at + 1); v.history.push(spec); v.at = v.history.length - 1; }
    v.sum.loads.push(spec.appFile ? `app file ${spec.appFile.url} (${spec.appFile.kind}; ${spec.appFile.served?.length ?? 0} files served${spec.appFile.refused?.length ? `, ${spec.appFile.refused.length} not served: ${spec.appFile.refused.slice(0, 3).map((x) => x.ref).join(' ')}` : ''}${spec.appFile.links?.length ? `, ${spec.appFile.links.length} links not followed` : ''})` : spec.html !== undefined ? `HTML string${spec.baseURL ? ` (base ${spec.baseURL})` : ''}` : spec.url);
    let src = null;
    if (spec.url !== undefined) {
      const bad = gate(spec.url);
      if (bad) { log({ ...entry, done: true, error: bad.error, note: bad.why, blockedBy: bad.blockedBy, mockedBy: bad.mockedBy }); v.el.removeAttribute('src'); v.el.removeAttribute('srcdoc'); fail(v, spec.url, bad.error, bad.why); return; }
      src = spec.url; const u = new URL(spec.url);
      const rule = /^https?:$/.test(u.protocol) ? parseRedirects(getSettings()?.redirects).rules.find((r) => (r.from.startsWith('*.') ? u.hostname.endsWith(r.from.slice(1)) : u.hostname === r.from)) : null;
      if (rule) { src = new URL(u.pathname + u.search + u.hash, rule.to).href; entry.via = rule.to.origin; }
    }
    log({ ...entry }); v.loading = true; v.t0 = now();
    v.el.onload = () => {
      if (token !== v.token || !v.loading) return; v.loading = false; clearTimeout(v.timer);
      const html = spec.html, title = html !== undefined ? ((/<title[^>]*>([^<]*)<\/title>/i.exec(html) ?? [])[1] ?? '') : undefined;
      log({ ...entry, done: true, ms: now() - v.t0, note: `${entry.note}; the frame's status, size and any refusal to be framed (X-Frame-Options, CSP frame-ancestors) are not visible to the page` });
      report({ id: v.id, code: 'commit', url: asked }); report({ id: v.id, code: 'finish', url: asked, ...(title !== undefined ? { title } : {}) }); if (title) report({ id: v.id, code: 'title', url: asked, title });
    };
    v.timer = setTimeout(() => { if (token === v.token && v.loading) { log({ ...entry, done: true, error: '-1001 timeout', note: `no load event within ${LOAD_TIMEOUT_MS / 1000} s` }); fail(v, asked, 'The request timed out.', `no load event within ${LOAD_TIMEOUT_MS / 1000} s`); } }, LOAD_TIMEOUT_MS);
    if (spec.appFile) { v.el.removeAttribute('src'); v.el.srcdoc = `${appFileCsp()}${spec.html}`; }
    else if (spec.html !== undefined) { v.el.removeAttribute('src'); v.el.srcdoc = spec.baseURL ? `<base href="${String(spec.baseURL).replace(/"/g, '&quot;')}">${spec.html}` : spec.html; }
    else { v.el.removeAttribute('srcdoc'); v.el.src = src; }
  };
  const ops = {
    create(m) {
      const el = document.createElement('iframe'); el.className = 'ios-webview'; el.dataset.webView = String(m.id); el.setAttribute('sandbox', SANDBOX); el.setAttribute('referrerpolicy', 'no-referrer'); el.setAttribute('title', `web view ${m.id}`);
      Object.assign(el.style, { position: 'absolute', border: '0', background: '#fff', zIndex: '5' });
      const v = { id: m.id, el, rect: { x: 0, y: 0, w: 0, h: 0, hidden: false }, history: [], at: -1, loading: false, sum: { id: m.id, sandbox: SANDBOX, loads: [], failures: [], closed: false } };
      views.set(m.id, v); summary.push(v.sum); place(v, m.rect); container.append(el);
      note(`web view (iframe) #${m.id} created: the page's own browser in a sandboxed frame (sandbox="${SANDBOX}", no allow-same-origin); no web engine and no JavaScript engine are shipped; script bridges and cookies shared with the app are not available`);
    },
    file(m) { const v = views.get(m.id); if (v) navigate(v, { html: m.html ?? '', baseURL: '', appFile: m }); },
    load(m) { const v = views.get(m.id); if (v) navigate(v, { url: m.url }); },
    html(m) { const v = views.get(m.id); if (v) navigate(v, { html: m.html ?? '', baseURL: m.baseURL ?? '' }); },
    frame(m) { const v = views.get(m.id); if (v) place(v, m.rect ?? m); },
    back(m) { const v = views.get(m.id); if (v && v.at > 0) { v.at--; navigate(v, v.history[v.at], { push: false }); } },
    forward(m) { const v = views.get(m.id); if (v && v.at < v.history.length - 1) { v.at++; navigate(v, v.history[v.at], { push: false }); } },
    reload(m) { const v = views.get(m.id); if (v && v.at >= 0) navigate(v, v.history[v.at], { push: false }); },
    stop(m) { const v = views.get(m.id); if (v?.loading) { v.token++; clearTimeout(v.timer); v.loading = false; v.el.removeAttribute('src'); v.el.removeAttribute('srcdoc'); report({ id: v.id, code: 'fail', url: v.history[v.at]?.url ?? 'about:blank', error: 'cancelled' }); } },
    close(m) { const v = views.get(m.id); if (v) { clearTimeout(v.timer); v.token++; v.el.remove(); views.delete(m.id); v.sum.closed = true; } },
  };
  return {
    handle(m) { ops[m.op]?.(m); },
    get views() { return views; },
    /** Lines for the diagnostics summary. */
    summaryLines() {
      if (!summary.length) return [];
      return [`web views (iframe, the page's own browser; no web engine, no JavaScript engine shipped): ${summary.length} created; sandbox="${SANDBOX}" (no allow-same-origin); script bridges, evaluateJavaScript and cookies shared with the app are not available; a refusal to be framed and in-frame network errors are not visible to the page (reported as finished)`,
        ...summary.map((s) => `  web view #${s.id}${s.closed ? ' (closed)' : ''}: ${s.loads.length} loads${s.loads.length ? ` (${s.loads.slice(0, 4).join('; ')})` : ''}${s.failures.length ? `; failed: ${s.failures.slice(0, 3).join('; ')}` : ''}`)];
    },
    clear() { for (const v of views.values()) { clearTimeout(v.timer); v.el.remove(); } views.clear(); summary.length = 0; },
  };
}
