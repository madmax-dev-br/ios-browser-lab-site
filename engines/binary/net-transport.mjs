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
// Redirect hosts (Controls › Network, the Android lab's rules: lib/host-map.js through net-rules.mjs): a rule "api.example.com → localhost:8080" sends the app's requests for that host there instead, like an /etc/hosts entry that can
// change port and scheme; the app still sees its own URL (response.url is reported as the URL the app asked for, rewritten back); every redirected request
// shows where it went. The transport adds no request of its own (no retry, no prefetch) and sends cookies or credentials of this page to nobody (credentials: 'omit').

import { compile, matchBlock, matchMockRecord, label, redirectFor } from '../../net-rules.mjs?b=d910422d66c5b60c3f4bfbd7d30da51fb62bfcbc';
import { localRelayUrl } from '../../local-relay.mjs?b=d910422d66c5b60c3f4bfbd7d30da51fb62bfcbc';
import { createRelayMuxPool } from './relay-mux.mjs?b=d910422d66c5b60c3f4bfbd7d30da51fb62bfcbc';

// header names fetch refuses to send from a page (Fetch standard, forbidden request-header names) and the prefixes it refuses
const FORBIDDEN = new Set(['accept-charset', 'accept-encoding', 'access-control-request-headers', 'access-control-request-method', 'connection', 'content-length', 'cookie', 'cookie2', 'date', 'dnt', 'expect', 'host', 'keep-alive', 'origin', 'referer', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'via']);
const RELAY_HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host', 'content-length', 'expect', 'accept-encoding']);
const forbidden = (name) => { const n = name.toLowerCase(); return FORBIDDEN.has(n) || n.startsWith('proxy-') || n.startsWith('sec-'); };

// What the Network panel's request window shows (the Android lab's window of a request): the request and response headers and bodies. A body is kept as text, its first
// BODY_CAP_BYTES only (the app always gets the whole body; the cut is said on the entry), and only when it is text (a binary body keeps its size alone). Set-Cookie never reaches
// here (a browser hides it) and the page sends no cookies, so nothing about cookies is recorded.
export const BODY_CAP_BYTES = 48 * 1024;
const TEXT_TYPE = /json|text\/|xml|javascript|x-www-form-urlencoded|graphql/i;
const textOf = (bytes, contentType) => {
  if (!bytes?.length) return '';
  try { const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }); return !TEXT_TYPE.test(contentType ?? '') && text.includes('\0') ? null : text; } catch { return null; }
};
const capture = () => { const parts = []; let kept = 0, truncated = false; return { add(bytes) { if (kept >= BODY_CAP_BYTES) { truncated = truncated || bytes.length > 0; return; } const take = bytes.subarray(0, BODY_CAP_BYTES - kept); parts.push(take.slice()); kept += take.length; if (take.length < bytes.length) truncated = true; }, bytes() { const out = new Uint8Array(kept); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }, get truncated() { return truncated; } }; };
const failureOutcome = (code) => (code === -1001 ? 'timeout' : code === -1009 ? 'offline' : 'error');

const hostMatches = (pattern, host) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) || host === pattern.slice(2) : host === pattern);

function mapRelayError(relayCode) {
  if (relayCode === 'ETIMEDOUT') return [-1001, 'The request timed out.'];
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(relayCode)) return [-1003, 'A server with the specified hostname could not be found.'];
  if (relayCode === 'ECONNRESET') return [-1005, 'The network connection was lost.'];
  if (/^(?:CERT_|ERR_TLS_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE)/.test(relayCode)) {
    return [-1202, 'The certificate for this server is invalid.'];
  }
  return [-1004, 'Could not connect to the server.'];
}

function normalizeResponseHeaders(rawEntries, isRelay) {
  const responseHeaders = [];
  let contentType = null;
  for (const [name, value] of rawEntries) {
    const lower = String(name).toLowerCase();
    if (lower === 'content-type' && contentType === null) contentType = String(value);
    if (isRelay && lower === 'x-apkweb-set-cookie') {
      try {
        const parsed = JSON.parse(String(value));
        if (Array.isArray(parsed)) for (const c of parsed) responseHeaders.push(['set-cookie', String(c)]);
      } catch { /* ignore malformed relay cookie header */ }
      continue;
    }
    if (isRelay && /^(?:access-control-|x-apkweb-|vary$)/i.test(lower)) continue;
    responseHeaders.push([String(name), String(value)]);
  }
  const emitHeaders = {};
  for (const [name, value] of responseHeaders) emitHeaders[name] = name in emitHeaders ? `${emitHeaders[name]}, ${value}` : value;
  return { responseHeaders, emitHeaders, contentType };
}

/**
 * `getSettings()` -> { connectivity: 'online'|'metered'|'offline', allowAll, hosts (text), hostMap ([{ from, to, enabled }]; or, saved before it, redirects (text)), mocks, blocks }, read at each request (a change on the page applies to
 * the next request). `log(entry)` receives the Network panel's entry at the start and at each change: { id, method, url, status, size, ms, error, via, note, done }.
 */
export function createFetchTransport({ getSettings, log, routes = null, now = () => performance.now(), WebSocketImpl = globalThis.WebSocket }) {
  const live = new Map();   // id -> { controller, timer }
  const muxPool = createRelayMuxPool({ WebSocketImpl });
  const decodeBase64 = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  return {
    start(request, emit) {
      const t0 = now(), entry = { id: request.id, method: request.method, url: request.url, status: null, size: 0, done: false, wall: Date.now(), api: request.via === 'socket' ? 'BSD socket' : 'URLSession', outcome: 'pending', ...(request.via === 'socket' ? { socket: true } : {}) };   // request.via === 'socket': carried for a BSD socket (macho/libsystem/sockets.js); `via` of the entry stays the Redirect hosts' target
      const update = (patch) => { Object.assign(entry, patch); log({ ...entry }); };
      const fail = (code, message, note, reason) => {
        if (entry.done) return;
        const error = `${code} ${message}`;
        update({ error, failure: { type: 'NSURLErrorDomain', message: error, ...(reason ? { reason } : {}) }, outcome: entry.blockId ? 'blocked-by-user' : failureOutcome(code), note: [entry.note, note].filter(Boolean).join(' · ') || undefined, done: true, ms: now() - t0 });
        live.delete(request.id);
        emit({ kind: 'failed', code, message });
      };
      // the request as the app made it (all its headers, before the browser drops those it cannot send) and its body, for the request window
      const reqHeaders = Object.entries(request.headers ?? {}).map(([k, v]) => [String(k), String(v)]), reqType = reqHeaders.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? null;
      entry.requestHeaders = reqHeaders;
      if (request.body?.length) { const sent = request.body.subarray(0, BODY_CAP_BYTES), text = textOf(sent, reqType); entry.requestBytes = request.body.length; if (text !== null) { entry.requestBody = text; if (request.body.length > BODY_CAP_BYTES) entry.requestBodyTruncated = true; } }
      try { const u0 = new URL(request.url); Object.assign(entry, { scheme: u0.protocol.replace(/:$/, ''), host: u0.hostname, port: u0.port ? Number(u0.port) : null, path: u0.pathname + u0.search }); } catch { /* unparsable: failed below */ }
      log({ ...entry });
      const s = getSettings() ?? {};
      let url; try { url = new URL(request.url); } catch { fail(-1000, 'bad URL', 'the URL could not be parsed'); return; }
      if (!/^https?:$/.test(url.protocol)) { fail(-1002, 'unsupported URL', `${url.protocol} is not carried by a browser (http and https only; no raw sockets)`); return; }
      // Blocked calls (first), then Endpoint mocks (net-rules.mjs): the user's debugging rules, each hit marked on the entry
      const rules = compile({ mocks: s.mocks ?? [], blocks: s.blocks ?? [] }), method0 = (request.method || 'GET').toUpperCase();
      const block = matchBlock(rules, url, method0);
      if (block) { update({ blockedBy: label(block), blockId: block.id, blockLabel: label(block) }); if (block.scope === 'host') fail(-1003, 'A server with the specified hostname could not be found.', `blocked by you (Controls › Network › Blocked calls: ${label(block)}): not sent`); else fail(-1004, 'Could not connect to the server.', `blocked by you (Controls › Network › Blocked calls: ${label(block)}): not sent`); return; }

      const controller = new AbortController(), timeout = Number(request.timeout) > 0 ? Number(request.timeout) : 60;
      let timedOut = false; const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout * 1000);
      live.set(request.id, { controller, timer });

      (async () => {
        const routeRule = routes?.match?.(url.href, method0) ?? null;
        if (routeRule) {
          const decision = await routes.holdAndDecide({ rule: routeRule, request });
          if (entry.done || (controller.signal.aborted && !timedOut)) return;
          if (timedOut) { fail(-1001, 'The request timed out.', `extension route timed out after ${timeout} s`); return; }
          if (decision?.action === 'abort') {
            update({ routedBy: routeRule.owner });
            fail(Number(decision.code) || -1004, String(decision.message || 'Aborted by extension route.'), `aborted by extension (${routeRule.owner})`);
            return;
          }
          if (decision?.action === 'fulfill') {
            clearTimeout(timer); live.delete(request.id);
            const status = Number(decision.status) || 200;
            const rawHeaders = decision.headers && typeof decision.headers === 'object' ? Object.entries(decision.headers) : [];
            const headersObj = {};
            const normHeaders = rawHeaders.map(([k, v]) => { headersObj[String(k)] = String(v); return [String(k), String(v)]; });
            const ctype = headersObj['content-type'] ?? headersObj['Content-Type'] ?? null;
            const bytes = decision.bodyBase64 !== undefined
              ? decodeBase64(String(decision.bodyBase64))
              : decision.bodyText !== undefined
                ? new TextEncoder().encode(String(decision.bodyText))
                : new Uint8Array(0);
            const shown = bytes.subarray(0, BODY_CAP_BYTES);
            const text = method0 === 'HEAD' ? '' : textOf(shown, ctype);
            update({ status, size: bytes.length, responseHeaders: normHeaders, contentType: ctype, routedBy: routeRule.owner, note: `answered by extension (${routeRule.owner}): not sent` });
            emit({ kind: 'response', status, url: url.href, headers: headersObj });
            if (bytes.length && method0 !== 'HEAD') emit({ kind: 'data', bytes });
            update({ done: true, outcome: 'response', responseBytes: bytes.length, ...(text !== null && text !== '' ? { responseBody: text, ...(bytes.length > BODY_CAP_BYTES ? { responseBodyTruncated: true } : {}) } : {}), ms: now() - t0 });
            emit({ kind: 'finished' });
            return;
          }
          if (decision?.action === 'continue') {
            if (decision.url) {
              try { url = new URL(String(decision.url), url); request = { ...request, url: url.href }; } catch { /* ignore invalid override URL */ }
            }
            if (decision.method) request = { ...request, method: String(decision.method).toUpperCase() };
            if (decision.headers && typeof decision.headers === 'object') request = { ...request, headers: decision.headers };
            if (decision.bodyBase64 !== undefined) request = { ...request, body: decodeBase64(String(decision.bodyBase64)) };
            else if (decision.bodyText !== undefined) request = { ...request, body: new TextEncoder().encode(String(decision.bodyText)) };
            update({ url: request.url, method: request.method, routedBy: routeRule.owner, note: `modified by extension (${routeRule.owner})` });
          }
        }

        const effMethod = (request.method || 'GET').toUpperCase();
        const record = matchMockRecord(rules, url, effMethod, request.body?.length ? request.body : null);
        if (record) {
          const mock = record.rule, answer = record.compiled.response;
          const delay = answer.delayMs;
          update({ mockedBy: label(mock), mockLabel: label(mock), mockId: mock.id, note: `answered by the lab (Controls › Network › Endpoint mocks: ${label(mock)}): not sent` });
          clearTimeout(timer);
          const mockTimer = setTimeout(() => {
            live.delete(request.id);
            if (delay >= timeout * 1000) { fail(-1001, 'The request timed out.', `the mock's delay (${delay} ms) is longer than the request's timeout (${timeout} s)`); return; }
            const bytes = answer.body, headers = {};
            for (const [name, value] of answer.headers) headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
            const ctype = headers['content-type'] ?? headers['Content-Type'] ?? null, shown = bytes.subarray(0, BODY_CAP_BYTES), text = effMethod === 'HEAD' ? '' : textOf(shown, ctype);
            update({ status: answer.status, size: bytes.length, responseHeaders: answer.headers.map(([n, v]) => [String(n), String(v)]), contentType: ctype });
            emit({ kind: 'response', status: answer.status, url: url.href, headers });
            if (bytes.length && effMethod !== 'HEAD') emit({ kind: 'data', bytes });
            update({ done: true, outcome: 'response', responseBytes: bytes.length, ...(text !== null && text !== '' ? { responseBody: text, ...(bytes.length > BODY_CAP_BYTES ? { responseBodyTruncated: true } : {}) } : {}), ms: now() - t0 }); emit({ kind: 'finished' });
          }, Math.min(delay, timeout * 1000));
          live.set(request.id, { controller: { abort() {} }, timer: mockTimer });
          return;
        }
        if (s.connectivity === 'offline') { clearTimeout(timer); live.delete(request.id); fail(-1009, 'The Internet connection appears to be offline.', 'the device has no connection (Controls › Network › Connectivity)'); return; }
        const host = url.hostname.toLowerCase(), rule = redirectFor(s, url);
        if (s.allowAll === false && !rule) { const allowed = String(s.hosts ?? '').split(/[\s,]+/).filter(Boolean).map((h) => h.toLowerCase()); if (!allowed.some((h) => hostMatches(h, host))) { clearTimeout(timer); live.delete(request.id); fail(-1009, 'The Internet connection appears to be offline.', `${host} is not in Allowed network hosts (Controls › Network)`); return; } }
        let target = url, via = null;
        if (rule) { target = rule.url; via = rule.origin; }
        const relay = localRelayUrl(s.relayOrigin, target);
        const headers = new Headers(), muxHeaders = [], dropped = [];
        let hasUserAgent = false;
        for (const [k, v] of Object.entries(request.headers ?? {})) {
          const lower = k.toLowerCase();
          if (lower === 'user-agent') hasUserAgent = true;
          if (relay) {
            if (RELAY_HOP_BY_HOP.has(lower) || lower.startsWith('x-apkweb-')) { dropped.push(k); continue; }
            const outName = forbidden(k) || lower === 'user-agent' ? `x-apkweb-${lower}` : k;
            muxHeaders.push([outName, String(v)]);
            try { headers.set(outName, String(v)); } catch { dropped.push(k); }
          } else {
            if (forbidden(k)) { dropped.push(k); continue; }
            try { headers.set(k, String(v)); } catch { dropped.push(k); }
          }
        }
        if (relay && !hasUserAgent) {
          headers.set('x-apkweb-user-agent', 'CFNetwork/1568 Darwin/27.2.0');
          muxHeaders.push(['x-apkweb-user-agent', 'CFNetwork/1568 Darwin/27.2.0']);
        }
        const notes = [entry.note, relay ? `through APK Lab Relay at ${relay.host}` : null, dropped.length ? `headers a browser does not send: ${dropped.join(', ')}` : null, s.connectivity === 'metered' ? 'constrained (cellular) network' : null].filter(Boolean);
        update({ via, ...(rule ? { redirectKey: rule.key, mappedUrl: target.href } : {}), ...(relay ? { relay: true } : {}), note: notes.join(' · ') || undefined });
        const method = effMethod, body = request.body?.length && !['GET', 'HEAD'].includes(method) ? request.body.slice() : undefined;
        if (relay) {
          let respType = null, headReceived = false;
          const captured = capture();
          const muxHandle = await muxPool.request(s.relayOrigin, {
            method,
            targetUrl: target.href,
            headers: muxHeaders,
            body,
            onHead(status, rawHeaders) {
              if (entry.done || (controller.signal.aborted && !timedOut)) return;
              headReceived = true;
              const { responseHeaders, emitHeaders, contentType } = normalizeResponseHeaders(rawHeaders, true);
              respType = contentType;
              update({ status, outcome: 'response', responseHeaders, contentType });
              emit({ kind: 'response', status, url: url.href, headers: emitHeaders });
            },
            onData(bytes) {
              if (entry.done || (controller.signal.aborted && !timedOut)) return;
              entry.size += bytes.length;
              if (method !== 'HEAD') captured.add(bytes);
              emit({ kind: 'data', bytes });
            },
            onEnd() {
              clearTimeout(timer); live.delete(request.id);
              if (entry.done || (controller.signal.aborted && !timedOut)) return;
              const text = textOf(captured.bytes(), respType);
              update({ done: true, responseBytes: entry.size, ...(text ? { responseBody: text, ...(captured.truncated ? { responseBodyTruncated: true } : {}) } : {}), ms: now() - t0 });
              emit({ kind: 'finished' });
            },
            onError(relayCode, relayMessage) {
              clearTimeout(timer);
              if (controller.signal.aborted && !timedOut) return;
              if (timedOut) { fail(-1001, 'The request timed out.', `no answer within ${timeout} s`); return; }
              const [code, message] = headReceived ? [-1005, 'The network connection was lost.'] : mapRelayError(relayCode);
              fail(code, message, `the relay reported ${relayCode}${relayMessage ? `: ${relayMessage}` : ''}`);
            },
          });
          if (muxHandle) {
            if (controller.signal.aborted) {
              muxHandle.abort();
              if (timedOut) fail(-1001, 'The request timed out.', `no answer within ${timeout} s`);
              return;
            }
            controller.signal.addEventListener('abort', () => {
              muxHandle.abort();
              if (timedOut) fail(-1001, 'The request timed out.', `no answer within ${timeout} s`);
            }, { once: true });
            return;
          }
          if (controller.signal.aborted && !timedOut) return;
          if (timedOut) { fail(-1001, 'The request timed out.', `no answer within ${timeout} s`); return; }
        }
        let response;
        try { response = await fetch((relay ?? target).href, { method, headers, body, signal: controller.signal, redirect: relay ? 'error' : 'follow', credentials: 'omit', cache: 'no-store', mode: 'cors' }); }
        catch (error) {
          clearTimeout(timer);
          if (controller.signal.aborted && !timedOut) return;   // cancelled by the app: network-host.mjs already queued -999
          if (timedOut) { fail(-1001, 'The request timed out.', `no answer within ${timeout} s`); return; }
          if (!(error instanceof TypeError)) { fail(-1, error.message ?? String(error)); return; }
          if (self.navigator?.onLine === false) fail(-1009, 'The Internet connection appears to be offline.', 'the browser is offline');
          else if (relay) fail(-1004, 'Could not connect to the server.', 'the browser could not reach the local relay');
          else fail(-1004, 'Could not connect to the server.', `blocked or unreachable: the browser does not say which (for example, CORS, DNS, TLS or connection failure)${via ? `; sent to ${via}` : ''}`, 'browser-fetch-rejected');
          return;
        }
        // the app sees the URL it asked for (a redirect host is the lab's routing, not the server's); a redirect the server made shows its own URL
        const relayCode = relay ? response.headers.get('x-apkweb-relay-error-code') : null;
        if (relayCode) {
          clearTimeout(timer);
          response.body?.cancel().catch(() => {});
          const [code, message] = mapRelayError(relayCode);
          fail(code, message, `the relay reported ${relayCode}`);
          return;
        }
        let finalUrl = relay ? url.href : response.url || target.href;
        if (!relay && rule && new URL(finalUrl).origin === rule.origin) finalUrl = new URL(new URL(finalUrl).pathname + new URL(finalUrl).search, url.origin).href;
        const captured = capture();
        const { responseHeaders, emitHeaders, contentType: respType } = normalizeResponseHeaders([...response.headers], Boolean(relay));
        update({ status: response.status, outcome: 'response', responseHeaders, contentType: respType, ...(response.redirected ? { finalUrl } : {}), redirected: response.redirected || undefined, ...(response.redirected ? { note: [entry.note, `redirected by the server: the browser followed it itself, so the intermediate responses (status, Location) are not visible; final URL ${finalUrl}`].filter(Boolean).join(' · ') } : {}) });
        emit({ kind: 'response', status: response.status, url: finalUrl, headers: emitHeaders });
        try {
          if (response.body) { const reader = response.body.getReader(); for (;;) { const { done, value } = await reader.read(); if (done) break; entry.size += value.length; if (method !== 'HEAD') captured.add(value); emit({ kind: 'data', bytes: value }); } }
          clearTimeout(timer); live.delete(request.id);
          const text = textOf(captured.bytes(), respType);
          update({ done: true, responseBytes: entry.size, ...(text ? { responseBody: text, ...(captured.truncated ? { responseBodyTruncated: true } : {}) } : {}), ms: now() - t0 }); emit({ kind: 'finished' });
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
