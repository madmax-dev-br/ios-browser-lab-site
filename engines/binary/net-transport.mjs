// NSURLSession's transport in the page (the contract of foundation/host-additions/network-host.mjs: { start(request, emit), cancel(id) }), over the browser's
// fetch from this Worker. Honest about what a browser cannot do, each case failing with the NSURLErrorDomain code a device would give and named in the Network
// panel, never answered by the lab:
//   - the device's connectivity (Controls › Network): "No connection" fails every request with -1009 (not connected) before anything is sent;
//   - "Allow all hosts" off: a host not in the list fails with -1009 as on a device that cannot reach it, and is named as blocked by the setting;
//   - a scheme other than http/https: -1002 (unsupported URL); a URL fetch cannot parse: -1000 (bad URL);
//   - the request's timeout (seconds, the app's URLRequest.timeoutInterval): an abort, -1001;
//   - a TypeError from fetch: the server is unreachable OR refused by CORS; the browser does not say which, so -1004 (cannot connect to host), or -1009 when
//     navigator.onLine says the browser itself is offline, with that sentence in the panel;
//   - requests of the app's BSD sockets (request.via === 'socket') take this same path, with the same rules, and are marked `socket: true` on their entry;
//   - headers a browser does not let a page set (Host, Cookie, Content-Length, Connection, Origin, Proxy-*, Sec-*, ...): fetch drops them; each dropped name is
//     listed on the request's entry. No raw sockets: only what fetch carries (http and https).
// What a browser's fetch does not let the page observe (answers for foundation/FOR-LAB-UI.md, in NOTES.md and the diagnostics summary):
//   redirects are followed by the browser (redirect: 'manual' gives an opaque response without status or Location, a service worker sees the same), so only response.url and `redirected` are known;
//   Set-Cookie is a forbidden response header and cookies live in the browser's jar: credentials are 'omit', so the page neither sends nor stores cookies for the app and the transport never sees Set-Cookie;
//   credentials 'omit' also means the browser never shows its own HTTP authentication dialog: a 401 reaches the app, which answers the challenge (WWW-Authenticate readable only if the server exposes it by CORS);
//   server trust (TLS) is the browser's and is not reported.
// Redirect hosts (Controls › Network): a rule "host = http://other:port" sends the app's requests for that host there instead, like an /etc/hosts entry that can
// change port and scheme; the app still sees its own URL (response.url is reported as the URL the app asked for, rewritten back); every redirected request
// shows where it went. The transport adds no request of its own (no retry, no prefetch) and sends cookies or credentials of this page to nobody (credentials: 'omit').

import { compile, matchBlock, matchMock, label } from '../../net-rules.mjs?b=ab20e2e81e273132e0b067d3d07492a9d61fa20b';

// header names fetch refuses to send from a page (Fetch standard, forbidden request-header names) and the prefixes it refuses
const FORBIDDEN = new Set(['accept-charset', 'accept-encoding', 'access-control-request-headers', 'access-control-request-method', 'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive', 'origin', 'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via']);
const forbidden = (name) => { const n = name.toLowerCase(); return FORBIDDEN.has(n) || n.startsWith('proxy-') || n.startsWith('sec-'); };

/** Parses "host = http://127.0.0.1:8123" lines (comma or newline separated). Returns [{ from, to: URL }] and the lines it could not read. */
export function parseRedirects(text) {
  const rules = [], bad = [];
  for (const line of String(text ?? '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)) {
    const m = /^([A-Za-z0-9.*-]+)\s*(?:=|->|→)\s*(\S+)$/.exec(line);
    let to = null; try { to = m ? new URL(m[2].includes('://') ? m[2] : `http://${m[2]}`) : null; } catch { /* bad */ }
    if (m && to && /^https?:$/.test(to.protocol)) rules.push({ from: m[1].toLowerCase(), to }); else bad.push(line);
  }
  return { rules, bad };
}
const hostMatches = (pattern, host) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) || host === pattern.slice(2) : host === pattern);

/**
 * `getSettings()` -> { connectivity: 'online'|'metered'|'offline', allowAll, hosts (text), redirects (text) }, read at each request (a change on the page applies to
 * the next request). `log(entry)` receives the Network panel's entry at the start and at each change: { id, method, url, status, size, ms, error, via, note, done }.
 */
export function createFetchTransport({ getSettings, log, now = () => performance.now() }) {
  const live = new Map();   // id -> { controller, timer }
  return {
    start(request, emit) {
      const t0 = now(), entry = { id: request.id, method: request.method, url: request.url, status: null, size: 0, done: false, ...(request.via === 'socket' ? { socket: true } : {}) };   // request.via === 'socket': carried for a BSD socket (macho/libsystem/sockets.js); `via` of the entry stays the Redirect hosts' target
      const update = (patch) => { Object.assign(entry, patch); log({ ...entry }); };
      const fail = (code, message, note) => { if (entry.done) return; update({ error: `${code} ${message}`, note, done: true, ms: now() - t0 }); live.delete(request.id); emit({ kind: 'failed', code, message }); };
      log({ ...entry });
      const s = getSettings() ?? {};
      let url; try { url = new URL(request.url); } catch { fail(-1000, 'bad URL', 'the URL could not be parsed'); return; }
      if (!/^https?:$/.test(url.protocol)) { fail(-1002, 'unsupported URL', `${url.protocol} is not carried by a browser (http and https only; no raw sockets)`); return; }
      // Blocked calls (first), then Endpoint mocks (net-rules.mjs): the user's debugging rules, each hit marked on the entry
      const rules = compile({ mocks: s.mocks ?? [], blocks: s.blocks ?? [] }), method0 = (request.method || 'GET').toUpperCase();
      const block = matchBlock(rules, url, method0);
      if (block) { update({ blockedBy: label(block) }); if (block.scope === 'host') fail(-1003, 'A server with the specified hostname could not be found.', `blocked by you (Controls › Network › Blocked calls: ${label(block)}): not sent`); else fail(-1004, 'Could not connect to the server.', `blocked by you (Controls › Network › Blocked calls: ${label(block)}): not sent`); return; }
      const mock = matchMock(rules, url, method0, request.body?.length ? new TextDecoder().decode(request.body) : '');
      if (mock) {
        const timeout = Number(request.timeout) > 0 ? Number(request.timeout) : 60, delay = Math.max(0, Number(mock.delayMs) || 0);
        update({ mockedBy: label(mock), note: `answered by the lab (Controls › Network › Endpoint mocks: ${label(mock)}): not sent` });
        const timer = setTimeout(() => {
          live.delete(request.id);
          if (delay >= timeout * 1000) { fail(-1001, 'The request timed out.', `the mock's delay (${delay} ms) is longer than the request's timeout (${timeout} s)`); return; }
          const bytes = new TextEncoder().encode(mock.body ?? ''), headers = Object.fromEntries((mock.headers ?? []).filter((h) => h.name).map((h) => [h.name, h.value ?? '']));
          if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) headers['Content-Length'] = String(bytes.length);
          update({ status: mock.status, size: bytes.length });
          emit({ kind: 'response', status: mock.status, url: url.href, headers });
          if (bytes.length && method0 !== 'HEAD') emit({ kind: 'data', bytes });
          update({ done: true, ms: now() - t0 }); emit({ kind: 'finished' });
        }, Math.min(delay, timeout * 1000));
        live.set(request.id, { controller: { abort() {} }, timer });
        return;
      }
      if (s.connectivity === 'offline') { fail(-1009, 'The Internet connection appears to be offline.', 'the device has no connection (Controls › Network › Connectivity)'); return; }
      const host = url.hostname.toLowerCase();
      if (s.allowAll === false) { const allowed = String(s.hosts ?? '').split(/[\s,]+/).filter(Boolean).map((h) => h.toLowerCase()); if (!allowed.some((h) => hostMatches(h, host))) { fail(-1009, 'The Internet connection appears to be offline.', `${host} is not in Allowed network hosts (Controls › Network)`); return; } }
      // Redirect hosts
      let target = url, via = null;
      const rule = parseRedirects(s.redirects).rules.find((r) => hostMatches(r.from, host));
      if (rule) { target = new URL(url.pathname + url.search, rule.to); via = rule.to.origin; }
      const headers = new Headers(), dropped = [];
      for (const [k, v] of Object.entries(request.headers ?? {})) { if (forbidden(k)) { dropped.push(k); continue; } try { headers.set(k, String(v)); } catch { dropped.push(k); } }
      const notes = [dropped.length ? `headers a browser does not send: ${dropped.join(', ')}` : null, s.connectivity === 'metered' ? 'constrained (cellular) network' : null].filter(Boolean);
      update({ via, note: notes.join(' · ') || undefined });
      const controller = new AbortController(), timeout = Number(request.timeout) > 0 ? Number(request.timeout) : 60;
      let timedOut = false; const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout * 1000);
      live.set(request.id, { controller, timer });
      const method = (request.method || 'GET').toUpperCase(), body = request.body?.length && !['GET', 'HEAD'].includes(method) ? request.body.slice() : undefined;
      (async () => {
        let response;
        try { response = await fetch(target.href, { method, headers, body, signal: controller.signal, redirect: 'follow', credentials: 'omit', cache: 'no-store', mode: 'cors' }); }
        catch (error) {
          clearTimeout(timer);
          if (controller.signal.aborted && !timedOut) return;   // cancelled by the app: network-host.mjs already queued -999
          if (timedOut) { fail(-1001, 'The request timed out.', `no answer within ${timeout} s`); return; }
          if (!(error instanceof TypeError)) { fail(-1, error.message ?? String(error)); return; }
          if (self.navigator?.onLine === false) fail(-1009, 'The Internet connection appears to be offline.', 'the browser is offline');
          else fail(-1004, 'Could not connect to the server.', `blocked or unreachable: the browser does not say which (no server, or the server does not allow this page by CORS)${via ? `; sent to ${via}` : ''}`);
          return;
        }
        // the app sees the URL it asked for (a redirect host is the lab's routing, not the server's); a redirect the server made shows its own URL
        let finalUrl = response.url || target.href;
        if (rule && finalUrl.startsWith(rule.to.origin)) finalUrl = new URL(new URL(finalUrl).pathname + new URL(finalUrl).search, url.origin).href;
        update({ status: response.status, redirected: response.redirected || undefined, ...(response.redirected ? { note: [entry.note, `redirected by the server: the browser followed it itself, so the intermediate responses (status, Location) are not visible; final URL ${finalUrl}`].filter(Boolean).join(' · ') } : {}) });
        emit({ kind: 'response', status: response.status, url: finalUrl, headers: Object.fromEntries(response.headers) });
        try {
          if (response.body) { const reader = response.body.getReader(); for (;;) { const { done, value } = await reader.read(); if (done) break; entry.size += value.length; emit({ kind: 'data', bytes: value }); } }
          clearTimeout(timer); live.delete(request.id); update({ done: true, ms: now() - t0 }); emit({ kind: 'finished' });
        } catch (error) {
          clearTimeout(timer);
          if (controller.signal.aborted && !timedOut) return;
          if (timedOut) fail(-1001, 'The request timed out.', `the body did not finish within ${timeout} s`); else fail(-1005, 'The network connection was lost.', error.message);
        }
      })();
    },
    cancel(id) { const r = live.get(id); if (!r) return; clearTimeout(r.timer); live.delete(id); r.controller.abort(); log({ id, error: '-999 cancelled', note: 'cancelled by the app', done: true }); },
  };
}
