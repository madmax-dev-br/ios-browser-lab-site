#!/usr/bin/env node
'use strict';
// APK Lab Relay: a small desktop app that lets APK Browser Lab reach any server without CORS errors.
//
// A browser refuses every response whose server does not authorise the page's origin (CORS), and the servers a real Android app talks to never authorise the lab. The lab can send
// its requests through a relay instead, and this is that relay: it repeats each request from this computer, as the device would send it, and answers the page with CORS headers.
// The relay itself (everything down to "the desktop app") is the lab's scripts/cors-relay.mjs, published at
// https://madmax-dev-br.github.io/apk-browser-lab-site/tools/cors-relay.mjs, plus the status page and its list of recent requests:
//  - GET /hello from an allowed page says this is the APK Lab Relay (since 0.6.0): the lab finds it on port 8787 by itself, with no token and no address to copy. An address from an
//    older version (/<token>/?url={url}) keeps working: that first path segment is accepted and ignored;
//  - the target is the `url` query parameter; headers a browser may not send (Cookie, User-Agent, Origin, Referer ...) arrive as `x-apkweb-<name>` and go out under their own name;
//  - redirects are followed here (a browser hides redirect responses from the page); credentials never follow a redirect to another host;
//  - Set-Cookie, which a browser never exposes, comes back as `x-apkweb-set-cookie`: a JSON array of the Set-Cookie values;
//  - a failure to reach the target is a 502 with `x-apkweb-relay-error-code` (ENOTFOUND, ECONNREFUSED, ETIMEDOUT, ECONNRESET, CERT_..., the codes Node uses) and
//    `x-apkweb-relay-error`, which the lab turns into the exception an Android device would throw (UnknownHostException, ConnectException, SSLHandshakeException ...);
//  - client certificates (mutual TLS, since 0.6.0; presented only to the request that names them since 0.7.0): the lab hands over the one an app chose for a destination; it is kept in memory only and presented to that destination alone;
//  - the parallel channel (since 0.4.0; /mux, a WebSocket): many exchanges at once over one connection, with a credit window per exchange (protocol at muxChannel and in README.md);
//  - WebView documents (since 0.5.0; src/webview.cjs): the lab's WebViews show web pages served here on http://<label>.localhost:<port>, every request decided by the lab;
//  - the adb device (since 0.8.0; src/adb.cjs; --platform android): while a lab page holds /adb, the relay is an Android device named APK-LAB for adb and Android Studio.
//
// Safety: it listens on 127.0.0.1 only, and every request (WebSocket upgrades included) must come from one of the allowed page origins, so another site open in the same browser
// cannot use it. There is no token: a program on this computer can use the relay as it could reach the network by itself. Destinations are not restricted. Nothing is stored but the
// settings (port, origins): what the app sends passes through and is forgotten.
const STATUS_ICON = 'data:image/png;base64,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';
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, createPrivateKey, X509Certificate } = require('node:crypto');
const net = require('node:net');
const tls = require('node:tls');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');
const { isIP } = net;
const { spawn } = require('node:child_process');
const { createWebViewRelay } = (() => { const module = { exports: {} }; (function (module, exports) {
'use strict';
// WebView documents through the relay (protocol 1). The same file is src/webview.cjs of the APK Lab Relay and scripts/relay-webview.cjs of the lab (keep them identical).
//
// Android's WebView shows any page; a browser page can only frame a page that allows it (X-Frame-Options, CSP frame-ancestors) and can never read or script a page of another
// origin. With the relay, the lab shows a WebView's documents from the relay instead: the iframe's address is http://<label>.localhost:<port>/<path>, where <label> (20 hex
// digits, random) stands for one origin of one WebView of one lab page (its "slot"). The relay fetches the real URL from this computer and answers the frame with it, so:
//  - framing headers and the page's CSP do not apply (they are not passed on); the lab's own CSP and its page bridge (src/webview-bridge.js) are put at the top of the main document;
//  - every request of the document (sub-resources, fetch/XHR, navigations) comes here first and is decided by the lab over the channel below, before anything leaves this computer:
//    the device's network policy, the app's cookies (the lab's CookieManager jar, never the browser's), the app's shouldInterceptRequest, the WebSettings user agent;
//  - Set-Cookie is handed to the lab (the browser never sees it), redirects are answered to the frame with the slot address of their target (the browser follows them, so each hop
//    is decided again and its cookies are stored first), absolute URLs of other origins in HTML and CSS are rewritten to their slots;
//  - the document's synchronous calls (a @JavascriptInterface method, document.cookie, a navigation the app may override) are POSTs to /__apkweb/* on its own slot, answered once
//    the lab answered: that is how a JavaScript interface method returns its value synchronously, as on Android.
//
// The channel: a WebSocket from the lab's Worker to /<token>/webview (the token and Origin rules of the per-request path). JSON text messages:
//   relay -> lab  {"t":"hello","v":1,"suffix":"localhost","port"}                  the first message
//   lab -> relay  {"t":"open","id","view","url"}                                    a slot for url's origin in WebView `view` -> {"t":"opened","id","frameUrl"}
//   relay -> lab  {"t":"slot","view","label","origin"}                              a slot the relay made (rewriting, /__apkweb/go, a redirect)
//   relay -> lab  {"t":"request","rid","view","url","method","nav","dest","user","redirectOf","headers"}  a request of a document -> the lab answers
//   lab -> relay  {"t":"decision","rid","allow","reason","status","upstream","cookie","userAgent","origin","referer","csp","inject","respond":{status,reason,mime,body(base64)}}
//   relay -> lab  {"t":"response","rid","status","reason","headers","setCookie","location"} | {"t":"response","rid","error":{code,message}};  then {"t":"done","rid","bytes"}
//   relay -> lab  {"t":"call","cid","view","kind":"js"|"cookie"|"nav","body"}  -> lab {"t":"result","cid","body"}   (a synchronous call of a document)
//   lab -> relay  {"t":"forget","view"}                                             the WebView was destroyed: its slots are gone
// Safety: the channel needs the token and an allowed Origin; a slot address is a capability (80 random bits) of one channel, gone when the channel closes; requests on a slot carry
// none of the browser's cookies and get none (Set-Cookie never reaches the browser); nothing is stored. The lab decides every request before it leaves this computer.
const http = require('node:http');
const zlib = require('node:zlib');
const { randomBytes, createHash } = require('node:crypto');

const WEBVIEW_VERSION = 1;
const LABEL = /^([a-f0-9]{20})\.localhost(?::(\d{1,5}))?$/i;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_BODY = 32 * 1024 * 1024, MAX_DOCUMENT = 32 * 1024 * 1024;
const ASK_MS = 30000, CALL_MS = 120000, SLOT_WAIT_MS = 3000;
// request headers that are the browser's (or the relay's), never the app's: the lab says what goes out instead (cookie, user agent, origin, referer)
const DROP_REQUEST = new Set(['host', 'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'content-length', 'expect', 'cookie', 'origin', 'referer', 'user-agent', 'accept-encoding', 'priority', 'dnt']);
// response headers that would stop the frame (framing, CSP, isolation), that belong to the server's origin (HSTS, CORS), or that the relay redoes (cookies, length, encoding)
const DROP_RESPONSE = new Set(['set-cookie', 'x-frame-options', 'content-security-policy', 'content-security-policy-report-only', 'cross-origin-opener-policy', 'cross-origin-embedder-policy',
  'cross-origin-resource-policy', 'strict-transport-security', 'alt-svc', 'report-to', 'nel', 'reporting-endpoints', 'clear-site-data', 'transfer-encoding', 'connection', 'keep-alive', 'location', 'refresh']);

function wsFrame(opcode, payload) {
  const n = payload.length, head = n < 126 ? 2 : n < 65536 ? 4 : 10, out = Buffer.alloc(head + n);
  out[0] = 0x80 | opcode; if (n < 126) out[1] = n; else if (n < 65536) { out[1] = 126; out.writeUInt16BE(n, 2); } else { out[1] = 127; out.writeUInt32BE(Math.floor(n / 0x100000000), 2); out.writeUInt32BE(n >>> 0, 6); }
  Buffer.from(payload).copy(out, head); return out;
}
function wsDecoder() {
  let buffer = Buffer.alloc(0), parts = null, partsOpcode = 0;
  return chunk => {
    buffer = Buffer.concat([buffer, chunk]); const out = [];
    for (;;) {
      if (buffer.length < 2) break;
      const fin = (buffer[0] & 0x80) !== 0, opcode = buffer[0] & 0x0f, masked = (buffer[1] & 0x80) !== 0; let length = buffer[1] & 0x7f, at = 2;
      if (length === 126) { if (buffer.length < 4) break; length = buffer.readUInt16BE(2); at = 4; } else if (length === 127) { if (buffer.length < 10) break; length = buffer.readUInt32BE(2) * 0x100000000 + buffer.readUInt32BE(6); at = 10; }
      const mask = at; if (masked) at += 4; if (buffer.length < at + length) break;
      const payload = Buffer.from(buffer.subarray(at, at + length)); if (masked) for (let i = 0; i < length; i++) payload[i] ^= buffer[mask + (i & 3)];
      buffer = buffer.subarray(at + length);
      if (opcode >= 0x8) { out.push({ opcode, payload }); continue; }
      if (opcode === 0) parts?.push(payload); else { parts = [payload]; partsOpcode = opcode; }
      if (fin && parts) { out.push({ opcode: partsOpcode, payload: Buffer.concat(parts) }); parts = null; }
    }
    return out;
  };
}
/** The body as a browser would read it: gzip, deflate (zlib or raw), br and zstd undone. */
function decode(bytes, coding) {
  const c = String(coding ?? '').trim().toLowerCase();
  if (!c || c === 'identity') return bytes;
  if (c === 'gzip' || c === 'x-gzip') return zlib.gunzipSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
  if (c === 'br') return zlib.brotliDecompressSync(bytes);
  if (c === 'zstd' && typeof zlib.zstdDecompressSync === 'function') return zlib.zstdDecompressSync(bytes);
  if (c === 'deflate') { const wrapped = bytes.length >= 2 && (bytes[0] & 0x0f) === 8 && ((bytes[0] << 8) | bytes[1]) % 31 === 0; return wrapped ? zlib.inflateSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH }) : zlib.inflateRawSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); }
  throw Object.assign(new Error(`content-encoding ${c} cannot be decoded`), { code: 'EENCODING' });
}
/** `snippet` as early in `html` (a binary string) as its doctype allows: after <head>, else after <html>, else after the doctype, else first. */
function injectIntoHead(html, snippet) {
  for (const pattern of [/<head(?:\s[^>]*)?>/i, /<html(?:\s[^>]*)?>/i, /<!doctype[^>]*>/i]) { const match = pattern.exec(html); if (match) return html.slice(0, match.index + match[0].length) + snippet + html.slice(match.index + match[0].length); }
  return snippet + html;
}
const ATTRIBUTE = /(\s(?:src|href|action|formaction|poster|data|background|srcset|imagesrcset)\s*=\s*)("([^"]*)"|'([^']*)')/gi;
const CSS_URL = /url\(\s*(["']?)((?:https?:)?\/\/[^"')\s]+)\1\s*\)/gi;
/** Absolute (and protocol-relative) URLs of HTML attributes and CSS url() through `map(url) -> url`; relative ones already resolve against the slot. `text` is a binary string. */
function rewriteMarkup(text, map, { html = true } = {}) {
  let out = text.replace(CSS_URL, (whole, quote, url) => `url(${quote}${map(url)}${quote})`);
  if (html) out = out.replace(ATTRIBUTE, (whole, name, quoted, double, single) => {
    const value = double ?? single, q = double !== undefined ? '"' : "'";
    const mapped = /srcset\s*=\s*$/i.test(name) ? value.split(',').map(part => part.replace(/^(\s*)(\S+)/, (m, space, url) => space + map(url))).join(',') : map(value);
    return `${name}${q}${mapped}${q}`;
  });
  return out;
}

/**
 * The WebView part of a relay. `allowed`: the page origins (Set); `upstream(url, method, headers, body, { signal })` -> Promise<http.IncomingMessage> makes ONE request (no redirect
 * followed); `port()`: the port the relay listens on; `note(item)`: the relay's recent-requests list.
 */
function createWebViewRelay({ token, allowed, upstream, port, note = () => {}, timeoutMs = 60000 }) {
  const labels = new Map();   // label -> { channel, view, origin }
  const channels = new Set();
  const waitingSlots = new Map();   // label -> [resolve] (a frame that asked before the lab's open arrived)
  let nextRid = 1, nextCid = 1;
  const slotBase = label => `http://${label}.localhost:${port()}`;
  const slotFor = (channel, view, origin) => {
    const key = `${view} ${origin}`; let label = channel.slots.get(key);
    if (label) return label;
    label = randomBytes(10).toString('hex'); channel.slots.set(key, label); labels.set(label, { channel, view, origin });
    channel.say({ t: 'slot', view, label, origin });
    for (const resolve of waitingSlots.get(label) ?? []) resolve();
    waitingSlots.delete(label);
    return label;
  };
  /** The slot address of real URL `url` in WebView `view` (absolute http/https only; anything else is returned as it is). */
  const toSlot = (channel, view, url) => {
    let parsed; try { parsed = new URL(url); } catch { return url; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return url;
    return slotBase(slotFor(channel, view, parsed.origin)) + parsed.pathname + parsed.search + parsed.hash;
  };
  const owns = req => LABEL.test(String(req.headers.host ?? ''));
  const findSlot = async label => {
    if (labels.has(label)) return labels.get(label);
    await new Promise(resolve => { const list = waitingSlots.get(label) ?? []; list.push(resolve); waitingSlots.set(label, list); setTimeout(resolve, SLOT_WAIT_MS).unref?.(); });
    return labels.get(label) ?? null;
  };
  const cors = (req, res) => {
    const origin = req.headers.origin; if (!origin) return;
    res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Access-Control-Allow-Credentials', 'true'); res.setHeader('Vary', 'Origin');
  };
  const plain = (req, res, status, text) => { if (res.headersSent) { res.destroy(); return; } cors(req, res); res.statusCode = status; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(text); };
  const readBody = async (req, limit = MAX_BODY) => { const chunks = []; let size = 0; for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(new Error('body too large'), { code: 'E2BIG' }); chunks.push(chunk); } return Buffer.concat(chunks); };
  /** Asks the lab and waits for its answer (`kind` 'ask': a request decision; 'call': a synchronous call of the document). */
  const ask = (channel, message, ms) => new Promise(resolve => {
    if (channel.closed) { resolve(null); return; }
    const id = message.t === 'request' ? `r${message.rid}` : `c${message.cid}`, timer = setTimeout(() => { channel.pending.delete(id); resolve(null); }, ms);
    timer.unref?.();
    channel.pending.set(id, value => { clearTimeout(timer); channel.pending.delete(id); resolve(value); });
    channel.say(message);
  });

  async function serve(req, res) {
    const started = Date.now(), host = String(req.headers.host ?? ''), label = LABEL.exec(host)[1].toLowerCase();
    const slot = await findSlot(label);
    if (!slot || slot.channel.closed) return plain(req, res, 404, 'unknown WebView document address (the WebView or its lab page is gone)');
    const { channel, view, origin } = slot, url = new URL(req.url, 'http://relay.invalid');
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {   // the frame is an opaque origin: every fetch of its own is cross-origin for the browser
      cors(req, res);
      res.setHeader('Access-Control-Allow-Methods', req.headers['access-control-request-method']);
      if (req.headers['access-control-request-headers']) res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers']);
      if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Access-Control-Max-Age', '600'); res.statusCode = 204; return res.end();
    }
    if (url.pathname.startsWith('/__apkweb/')) return special(req, res, channel, view, origin, url);
    const real = origin + url.pathname + url.search, nav = req.headers['sec-fetch-mode'] === 'navigate', rid = nextRid++;
    let body; try { body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req); } catch { return plain(req, res, 413, 'request body over 32 MiB'); }
    const redirectOf = channel.redirects.get(real) ?? null; if (redirectOf !== null) channel.redirects.delete(real);
    const decision = await ask(channel, { t: 'request', rid, view, url: real, method: req.method, nav, dest: String(req.headers['sec-fetch-dest'] ?? ''), user: req.headers['sec-fetch-user'] === '?1', redirectOf,
      headers: Object.entries(req.headers).filter(([name]) => !DROP_REQUEST.has(name) && !name.startsWith('sec-')).map(([name, value]) => [name, String(value)]) }, ASK_MS);
    if (!decision || !decision.allow) {
      note({ method: req.method, url: shown(real), status: 0, error: decision?.reason ?? 'refused', ms: Date.now() - started, via: 'webview' });
      if (decision?.status) return plain(req, res, decision.status, decision.reason ?? '');   // the lab cancelled a navigation (204) or answered a status
      return res.destroy();   // refused by the device's policy: the frame sees a network error, as for a host that does not resolve
    }
    if (decision.respond) {   // the app's own answer (shouldInterceptRequest)
      const bytes = Buffer.from(decision.respond.body ?? '', 'base64');
      cors(req, res); res.statusCode = decision.respond.status || 200; res.statusMessage = decision.respond.reason || http.STATUS_CODES[res.statusCode] || '';
      res.setHeader('Content-Type', decision.respond.mime || 'application/octet-stream'); res.setHeader('Cache-Control', 'no-store'); if (decision.csp) res.setHeader('Content-Security-Policy', decision.csp);
      const html = /^text\/html/i.test(decision.respond.mime ?? '') && decision.inject ? Buffer.from(injectIntoHead(bytes.toString('latin1'), decision.inject), 'latin1') : bytes;
      res.setHeader('Content-Length', String(html.length)); channel.say({ t: 'done', rid, bytes: html.length });
      return res.end(req.method === 'HEAD' ? undefined : html);
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) { if (DROP_REQUEST.has(name) || name.startsWith('sec-') || name.startsWith('x-apkweb-')) continue; for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v); }
    if (decision.cookie) headers.set('cookie', decision.cookie);
    if (decision.userAgent) headers.set('user-agent', decision.userAgent);
    if (req.headers.origin && decision.origin) headers.set('origin', decision.origin);
    if (decision.referer) headers.set('referer', decision.referer);
    headers.set('accept-encoding', 'gzip, deflate, br');
    let target; try { target = new URL(decision.upstream || real); } catch { return plain(req, res, 400, 'invalid upstream URL'); }
    const controller = new AbortController(); res.on('close', () => { if (!res.writableFinished) controller.abort(); });
    let response;
    try { response = await upstream(target, req.method, headers, body, { signal: controller.signal, timeoutMs }); }
    catch (error) {
      const code = error?.code ?? 'EFETCH', message = String(error?.message ?? error).replace(/[\r\n]+/g, ' ').slice(0, 300);
      channel.say({ t: 'response', rid, error: { code, message } });
      note({ method: req.method, url: shown(real), status: 502, error: code, ms: Date.now() - started, via: 'webview' });
      if (nav) return plain(req, res, 502, `${code}: ${message}`);
      return res.destroy();
    }
    const status = response.statusCode, setCookie = response.headers['set-cookie'] ?? [], location = response.headers.location;
    let next = null; if ([301, 302, 303, 307, 308].includes(status) && location) { try { next = new URL(location, real).href; } catch { next = null; } }
    const listed = []; for (const [name, value] of Object.entries(response.headers)) if (name !== 'set-cookie') for (const v of Array.isArray(value) ? value : [value]) listed.push([name, String(v)]);
    channel.say({ t: 'response', rid, status, reason: response.statusMessage ?? '', headers: listed, setCookie, location: next });   // before the frame can follow the redirect: its cookies are stored first
    note({ method: req.method, url: shown(real), status, ms: Date.now() - started, via: 'webview' });
    cors(req, res);
    res.statusCode = status; res.statusMessage = response.statusMessage || http.STATUS_CODES[status] || '';
    const exposed = [];
    for (const [name, value] of Object.entries(response.headers)) { if (DROP_RESPONSE.has(name) || name.startsWith('access-control-')) continue; res.setHeader(name, value); exposed.push(name); }
    if (req.headers.origin && exposed.length) res.setHeader('Access-Control-Expose-Headers', exposed.join(', '));
    if (decision.csp) res.setHeader('Content-Security-Policy', decision.csp);   // the lab's policy for the document and what it loads (src/webview-bridge.js relayCsp)
    res.setHeader('Cache-Control', 'no-store');   // every request must come back here: the lab decides each one (policy, cookies, its log)
    if (next) { channel.redirects.set(next, rid); res.setHeader('Location', toSlot(channel, view, next)); }
    const type = String(response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    const markup = type === 'text/html' || type === 'application/xhtml+xml', css = type === 'text/css';
    if (req.method === 'HEAD' || !(markup || css) || status === 204 || status === 304) {
      let bytes = 0; response.on('data', chunk => { bytes += chunk.length; });
      response.on('end', () => channel.say({ t: 'done', rid, bytes })); response.on('error', () => res.destroy());
      return response.pipe(res);
    }
    let raw; try { raw = await readBody(response, MAX_DOCUMENT); } catch (error) { channel.say({ t: 'response', rid, error: { code: error?.code ?? 'ECONNRESET', message: 'the document could not be read' } }); return res.destroy(); }
    let text; try { text = decode(raw, response.headers['content-encoding']).toString('latin1'); } catch (error) { channel.say({ t: 'response', rid, error: { code: error.code ?? 'EENCODING', message: error.message } }); return res.destroy(); }
    const map = value => { const absolute = /^(https?:)?\/\//i.test(value); if (!absolute) return value; try { const parsed = new URL(value, real); return parsed.origin === origin ? value.replace(/^(https?:)?\/\/[^/?#]+/i, slotBase(slotFor(channel, view, origin))) : toSlot(channel, view, parsed.href); } catch { return value; } };
    text = rewriteMarkup(text, map, { html: markup });
    if (markup && decision.inject) text = injectIntoHead(text, decision.inject);
    const out = Buffer.from(text, 'latin1');
    res.removeHeader('content-encoding'); res.setHeader('Content-Length', String(out.length));
    channel.say({ t: 'done', rid, bytes: out.length });
    res.end(out);
  }

  /** /__apkweb/*: the document's synchronous calls, and /__apkweb/go?u=<url> (the slot of a URL a script built for another origin). */
  async function special(req, res, channel, view, origin, url) {
    if (url.pathname === '/__apkweb/go') {
      const target = url.searchParams.get('u') ?? '';
      let parsed; try { parsed = new URL(target); } catch { return plain(req, res, 400, 'invalid u'); }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return plain(req, res, 400, 'only http and https');
      cors(req, res); res.statusCode = 307; res.setHeader('Location', toSlot(channel, view, parsed.href)); res.setHeader('Cache-Control', 'no-store'); return res.end();
    }
    const kind = { '/__apkweb/js': 'js', '/__apkweb/cookie': 'cookie', '/__apkweb/nav': 'nav' }[url.pathname];
    if (!kind || req.method !== 'POST') return plain(req, res, 404, 'unknown');
    let body; try { body = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString('utf8')); } catch { return plain(req, res, 400, 'a JSON body is expected'); }
    const cid = nextCid++, answer = await ask(channel, { t: 'call', cid, view, kind, origin, body }, CALL_MS);
    cors(req, res); res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(answer ?? { ok: false, error: 'the lab did not answer' }));
  }

  /** The lab's channel (an upgrade of /<token>/webview). */
  function channel(req, socket) {
    const origin = req.headers.origin ?? '';
    const refuse = (status, text, message) => { socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${message}`); };
    if (!allowed.has(origin)) return refuse(403, 'Forbidden', `origin not allowed: ${origin || '(none)'}`);
    const key = req.headers['sec-websocket-key']; if (!key || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') return refuse(400, 'Bad Request', 'a WebSocket upgrade is expected');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${createHash('sha1').update(key + WS_GUID).digest('base64')}`, '', ''].join('\r\n'));
    socket.setNoDelay?.(true);
    const state = { closed: false, slots: new Map(), pending: new Map(), redirects: new Map(), socket, say: value => { if (!state.closed && !socket.destroyed) socket.write(wsFrame(0x1, Buffer.from(JSON.stringify(value)))); } };
    channels.add(state);
    const forget = view => { for (const [slotKey, label] of [...state.slots]) if (view === null || slotKey.startsWith(`${view} `)) { state.slots.delete(slotKey); labels.delete(label); } };
    const close = () => { if (state.closed) return; state.closed = true; channels.delete(state); forget(null); for (const resolve of [...state.pending.values()]) resolve(null); state.pending.clear(); };
    const onText = text => {
      let message; try { message = JSON.parse(text); } catch { return; }
      if (message?.t === 'open') {
        let parsed; try { parsed = new URL(String(message.url)); } catch { parsed = null; }
        if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !Number.isSafeInteger(message.view)) { state.say({ t: 'opened', id: message.id, error: 'only http and https documents' }); return; }
        state.say({ t: 'opened', id: message.id, frameUrl: toSlot(state, message.view, parsed.href) });
      } else if (message?.t === 'decision') state.pending.get(`r${message.rid}`)?.(message);
      else if (message?.t === 'result') state.pending.get(`c${message.cid}`)?.(message.body ?? null);
      else if (message?.t === 'forget' && Number.isSafeInteger(message.view)) forget(message.view);
    };
    const decodeFrames = wsDecoder();
    socket.on('data', chunk => {
      for (const { opcode, payload } of decodeFrames(chunk)) {
        if (opcode === 0x1) onText(payload.toString('utf8'));
        else if (opcode === 0x9) socket.write(wsFrame(0xA, payload));
        else if (opcode === 0x8) { close(); if (!socket.destroyed) socket.end(wsFrame(0x8, Buffer.from([1000 >> 8, 1000 & 255]))); }
      }
    });
    socket.on('error', () => {}); socket.on('close', close);
    state.say({ t: 'hello', v: WEBVIEW_VERSION, suffix: 'localhost', port: port() });
  }
  const shown = real => { try { const parsed = new URL(real); return `${parsed.protocol}//${parsed.host}${parsed.pathname}`; } catch { return '(invalid url)'; } };
  return { owns, serve, channel, channelCount: () => channels.size, slotCount: () => labels.size, close: () => { for (const state of [...channels]) state.socket.destroy(); } };
}

module.exports = { WEBVIEW_VERSION, createWebViewRelay, injectIntoHead, rewriteMarkup, decode };

})(module, module.exports); return module.exports; })();
const { createAdbBridge, DEFAULT_NAME: DEFAULT_DEVICE_NAME } = (() => { const module = { exports: {} }; (function (module, exports) {
'use strict';
// The lab's virtual device as an Android device for adb and Android Studio (bridge protocol 1, since 0.8.0).
//
// While a lab page is connected to the channel below, the relay is an Android device on this computer: it listens on an emulator port (127.0.0.1:5555, or the next free odd port up
// to 5585) and speaks the ADB transport protocol there, as an emulator's adbd does. The adb server finds it by itself: it scans those ports when it starts, and the relay tells a
// running server (host:emulator:<port> on 127.0.0.1:5037), as an emulator does. So `adb devices` lists `emulator-5554  device` (model APK-LAB), Android Studio shows it, and every
// adb command (shell, exec-out, install, push, pull, logcat, emu ...) goes to the lab page, which runs it on its virtual device. The console port (the adb port - 1) answers
// `adb emu` / Android Studio's console commands (avd name ...). When the last lab page leaves, the device stays for a short grace (a reload) and then goes away.
//
// What the relay does itself: the ADB transport (CNXN, OPEN, WRTE, OKAY, CLSE, one write in flight per stream), the shell protocol v2 framing (stdout, stderr, exit code, stdin,
// window size), and the file sync protocol (STAT, LIST, SEND, RECV, QUIT), which it turns into file operations of the lab. The lab never sees ADB bytes.
//
// The channel: a WebSocket from the lab page to ws://127.0.0.1:<relay port>/adb (the relay's Origin rule). Text messages are JSON; binary messages are [kind u8][id u32 BE][bytes]:
//   kind 1 relay -> lab: a stream's stdin, or the bytes of a file being written      kind 2 lab -> relay: a stream's stdout, or the bytes of a file being read
//   kind 3 lab -> relay: a stream's stderr
//   lab -> relay  {"t":"hello","v":1,"props":{"ro.build.version.sdk":"34",...}}       first message; props go into the device banner (ro.product.* are the relay's name)
//   relay -> lab  {"t":"ready","v":1,"serial":"emulator-5554","adbPort":5555,"consolePort":5554,"name":"APK-LAB","props":{...}}   the device is listed by adb now
//   relay -> lab  {"t":"replaced"}                                                     another lab page took the device over; this channel is closed next
//   relay -> lab  {"t":"open","id","kind":"shell"|"exec"|"service","command","pty","term","service"}   a stream (adb shell / exec-out / any other service string)
//   lab -> relay  {"t":"ok","id"} | {"t":"refuse","id","message"}                      the stream is accepted (then output) or refused (adb sees it closed)
//   lab -> relay  kind 2 / kind 3 frames, then {"t":"exit","id","code"}                the command's output and its exit status (the stream closes after the output left)
//   relay -> lab  kind 1 frames, {"t":"eof","id"}, {"t":"window","id","rows","cols"}, {"t":"close","id"}   stdin, stdin closed, terminal size, adb closed the stream
//   relay -> lab  {"t":"file","id","op":"stat"|"list"|"read","path"}                    a sync request (adb push / pull / install)
//   relay -> lab  {"t":"file","id","op":"write","path","mode","mtime","size"} + `size` bytes in kind 1 frames
//   lab -> relay  {"t":"file","id","ok":true,"mode","size","mtime"} (stat) | {"ok":true,"entries":[{name,mode,size,mtime}]} (list) | {"ok":true,"size"} + `size` bytes in kind 2
//                 frames (read) | {"ok":true} (write) | {"t":"file","id","ok":false,"message"}   mode is the st_mode number (0o100644 a file, 0o40755 a folder), mtime in seconds
//   relay -> lab  {"t":"console","id","command"}  ->  lab {"t":"console","id","ok":true|false,"text"}   an emulator console command (adb emu geo fix ..., rotate ...)
// Safety: the ADB and console ports listen on 127.0.0.1 only, and only while an allowed lab page holds the channel. adb has no authentication on an emulator port, as on an
// emulator: a program on this computer can use the device, as it can use an emulator. Nothing is stored.
const net = require('node:net');
const { createHash } = require('node:crypto');

const ADB_BRIDGE_VERSION = 1;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const A_CNXN = 0x4e584e43, A_AUTH = 0x48545541, A_OPEN = 0x4e45504f, A_OKAY = 0x59414b4f, A_CLSE = 0x45534c43, A_WRTE = 0x45545257;
const A_VERSION = 0x01000001, MAX_PAYLOAD = 1024 * 1024;
const DEVICE_FEATURES = ['shell_v2'];
const FIRST_PORT = 5555, LAST_PORT = 5585, ADB_SERVER_PORT = 5037;
const KIND_IN = 1, KIND_OUT = 2, KIND_ERR = 3;
const OPEN_MS = 30000, FILE_MS = 300000, CONSOLE_MS = 10000, GRACE_MS = 8000, NOTIFY_MS = 10000;
const MAX_FILE = 1024 * 1024 * 1024, SYNC_DATA = 64 * 1024;
const DEFAULT_NAME = 'APK-LAB';

// ---- WebSocket frames (the same as relay.cjs and webview.cjs, kept here so the file stands alone) ----
function wsFrame(opcode, payload) {
  const n = payload.length, head = n < 126 ? 2 : n < 65536 ? 4 : 10, out = Buffer.alloc(head + n);
  out[0] = 0x80 | opcode; if (n < 126) out[1] = n; else if (n < 65536) { out[1] = 126; out.writeUInt16BE(n, 2); } else { out[1] = 127; out.writeUInt32BE(Math.floor(n / 0x100000000), 2); out.writeUInt32BE(n >>> 0, 6); }
  payload.copy(out, head); return out;
}
function wsDecoder() {
  let buffer = Buffer.alloc(0), parts = null, partsOpcode = 0;
  return chunk => {
    buffer = Buffer.concat([buffer, chunk]); const out = [];
    for (;;) {
      if (buffer.length < 2) break;
      const fin = (buffer[0] & 0x80) !== 0, opcode = buffer[0] & 0x0f, masked = (buffer[1] & 0x80) !== 0; let length = buffer[1] & 0x7f, at = 2;
      if (length === 126) { if (buffer.length < 4) break; length = buffer.readUInt16BE(2); at = 4; } else if (length === 127) { if (buffer.length < 10) break; length = buffer.readUInt32BE(2) * 0x100000000 + buffer.readUInt32BE(6); at = 10; }
      const mask = at; if (masked) at += 4; if (buffer.length < at + length) break;
      const payload = Buffer.from(buffer.subarray(at, at + length)); if (masked) for (let i = 0; i < length; i++) payload[i] ^= buffer[mask + (i & 3)];
      buffer = buffer.subarray(at + length);
      if (opcode >= 0x8) { out.push({ opcode, payload }); continue; }
      if (opcode === 0) parts?.push(payload); else { parts = [payload]; partsOpcode = opcode; }
      if (fin && parts) { out.push({ opcode: partsOpcode, payload: Buffer.concat(parts) }); parts = null; }
    }
    return out;
  };
}
const binaryFrame = (kind, id, bytes) => { const payload = Buffer.allocUnsafe(5 + bytes.length); payload[0] = kind; payload.writeUInt32BE(id >>> 0, 1); bytes.copy(payload, 5); return wsFrame(0x2, payload); };

// ---- the ADB transport ----
/** One ADB message: the 24-byte header (little-endian) and its payload. The checksum is the byte sum (hosts of protocol 0x01000001 and later do not check it). */
function adbPacket(command, arg0, arg1, data = Buffer.alloc(0)) {
  const out = Buffer.allocUnsafe(24 + data.length); let sum = 0; for (const byte of data) sum = (sum + byte) >>> 0;
  out.writeUInt32LE(command, 0); out.writeUInt32LE(arg0 >>> 0, 4); out.writeUInt32LE(arg1 >>> 0, 8); out.writeUInt32LE(data.length, 12); out.writeUInt32LE(sum, 16); out.writeUInt32LE((command ^ 0xffffffff) >>> 0, 20);
  data.copy(out, 24); return out;
}
/** The ADB messages of a byte stream: push(chunk) -> [{ command, arg0, arg1, data }]; throws on a header that is not ADB. */
function adbDecoder() {
  let buffer = Buffer.alloc(0);
  return chunk => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk; const out = [];
    while (buffer.length >= 24) {
      const command = buffer.readUInt32LE(0), length = buffer.readUInt32LE(12);
      if (((command ^ 0xffffffff) >>> 0) !== buffer.readUInt32LE(20)) throw new Error('not an ADB message');
      if (length > MAX_PAYLOAD) throw new Error(`ADB message of ${length} bytes`);
      if (buffer.length < 24 + length) break;
      out.push({ command, arg0: buffer.readUInt32LE(4), arg1: buffer.readUInt32LE(8), data: Buffer.from(buffer.subarray(24, 24 + length)) });
      buffer = buffer.subarray(24 + length);
    }
    return out;
  };
}
/** What a service string asks for: shell (v1 or v2, pty or raw), exec, sync, or another service the lab decides (jdwp, reboot, tcp:..., framebuffer ...). */
function parseService(service) {
  if (service === 'sync:') return { kind: 'sync' };
  const shell = /^shell(,[^:]*)?:([\s\S]*)$/.exec(service);
  if (shell) {
    const options = (shell[1] ?? '').split(',').filter(Boolean), command = shell[2];
    return { kind: 'shell', command, v2: options.includes('v2'), pty: options.includes('pty') || (!options.includes('raw') && command === ''), term: options.find(option => option.startsWith('TERM='))?.slice(5) ?? null };
  }
  if (service.startsWith('exec:')) return { kind: 'exec', command: service.slice(5) };
  return { kind: 'service', service };
}
/** A property value as the banner can carry it (no ; = or :, one line): the adb server splits the banner at ':' (parse_banner), so a ':' in a value (ro.build.fingerprint) would hide
 *  the rest of the banner, features=shell_v2 included, and adb would fall back to the shell without exit codes. */
const bannerValue = value => String(value ?? '').replace(/[;=:\r\n\0]/g, ' ').trim().slice(0, 200);
const propKey = key => /^[A-Za-z0-9_.\-]{1,96}$/.test(key);
function bannerOf(name, props) {
  const fields = { 'ro.product.name': name, 'ro.product.model': name, 'ro.product.device': name };
  for (const [key, value] of Object.entries(props ?? {})) if (propKey(key) && !key.startsWith('ro.product.') && key !== 'features') fields[key] = bannerValue(value);
  return Buffer.from(`device::${Object.entries(fields).map(([key, value]) => `${key}=${bannerValue(value)}`).join(';')};features=${DEVICE_FEATURES.join(',')}`);
}
/** The properties the lab should answer getprop with, so adb, Android Studio and the banner agree on the device. */
function deviceProps(name, serial, consolePort) {
  return { 'ro.product.model': name, 'ro.product.name': name, 'ro.product.device': name, 'ro.product.manufacturer': 'APK Lab', 'ro.product.brand': 'apklab',
    'ro.serialno': serial, 'ro.boot.serialno': serial, 'ro.kernel.qemu': '1', 'ro.boot.qemu': '1', 'ro.boot.qemu.avd_name': name, 'ro.kernel.qemu.avd_name': name,
    'ro.boot.qemu.console_port': String(consolePort) };
}
const shellPacket = (id, bytes) => { const out = Buffer.allocUnsafe(5 + bytes.length); out[0] = id; out.writeUInt32LE(bytes.length, 1); bytes.copy(out, 5); return out; };
const syncHeader = (id, value) => { const out = Buffer.allocUnsafe(8); out.write(id, 0, 'latin1'); out.writeUInt32LE(value >>> 0, 4); return out; };
const syncFail = message => { const text = Buffer.from(String(message).slice(0, 4000)); return Buffer.concat([syncHeader('FAIL', text.length), text]); };
const u32 = value => Math.max(0, Math.min(0xffffffff, Math.floor(Number(value) || 0)));

/** Tells the adb server on this computer that an emulator listens on `port` (what the emulator does when it starts); nothing happens if no server runs. */
function notifyAdbServer(port, serverPort = ADB_SERVER_PORT) {
  return new Promise(resolve => {
    const request = `host:emulator:${port}`, socket = net.connect({ host: '127.0.0.1', port: serverPort });
    const done = ok => { socket.destroy(); resolve(ok); };
    socket.setTimeout(2000, () => done(false));
    socket.on('connect', () => socket.end(request.length.toString(16).padStart(4, '0') + request));
    socket.on('error', () => done(false)); socket.on('close', () => resolve(true));
  });
}
const listen = (server, port) => new Promise(resolve => {
  const onError = () => { server.off('listening', onListening); resolve(false); }, onListening = () => { server.off('error', onError); resolve(true); };
  server.once('error', onError); server.once('listening', onListening); server.listen(port, '127.0.0.1');
});

/**
 * The bridge: `channel(req, socket)` takes the lab's WebSocket upgrade on /adb, `status()` says what adb sees, `close()` ends it all.
 * Options: allowed (Set of page origins), name (the device's name), port (the preferred adb port, odd, 5555 by default; the next free odd one is taken), adbServerPort, note(item).
 */
function createAdbBridge({ allowed, name = DEFAULT_NAME, port: preferredPort = FIRST_PORT, adbServerPort = ADB_SERVER_PORT, note = () => {}, graceMs = GRACE_MS } = {}) {
  name = bannerValue(name) || DEFAULT_NAME;
  let lab = null;                 // the lab channel that answers: { socket, say, send, closed, pending: Map id -> handler }
  let listening = null;           // { adbServer, consoleServer, adbPort, consolePort, serial }
  let graceTimer = null, notifyTimer = null, nextId = 1, closed = false;
  const hosts = new Set();        // the ADB connections (adb servers, Android Studio's adb)
  const labs = new Set();
  const allocId = () => { const id = nextId; nextId = nextId >= 0x7fffffff ? 1 : nextId + 1; return id; };

  // ---- the device's ports ----
  async function startListening() {
    if (listening) return listening;
    const first = preferredPort % 2 ? preferredPort : preferredPort + 1;
    const candidates = [first, ...Array.from({ length: (LAST_PORT - FIRST_PORT) / 2 + 1 }, (_, i) => FIRST_PORT + 2 * i).filter(p => p !== first)];
    for (const adbPort of candidates) {
      const adbServer = net.createServer(socket => hostConnection(socket));
      if (!(await listen(adbServer, adbPort))) continue;
      const consoleServer = net.createServer(socket => consoleConnection(socket)), consolePort = adbPort - 1;
      const withConsole = await listen(consoleServer, consolePort);
      listening = { adbServer, consoleServer: withConsole ? consoleServer : null, adbPort, consolePort, serial: `emulator-${consolePort}` };
      note({ method: 'ADB', url: `adb device ${listening.serial} (127.0.0.1:${adbPort})`, status: 200, ms: 0 });
      notifyAdbServer(adbPort, adbServerPort);
      notifyTimer = setInterval(() => { if (!hosts.size) notifyAdbServer(adbPort, adbServerPort); }, NOTIFY_MS); notifyTimer.unref?.();
      return listening;
    }
    throw new Error(`no free emulator port between ${FIRST_PORT} and ${LAST_PORT}`);
  }
  function stopListening() {
    clearInterval(notifyTimer); notifyTimer = null;
    for (const host of hosts) host.destroy();
    if (!listening) return;
    listening.adbServer.close(); listening.consoleServer?.close(); listening = null;
  }

  // ---- the lab's channel ----
  function channel(req, socket) {
    const origin = req.headers.origin ?? '';
    const refuse = (status, text, message) => { socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${message}`); };
    if (!allowed.has(origin)) return refuse(403, 'Forbidden', `origin not allowed: ${origin || '(none)'}`);
    const key = req.headers['sec-websocket-key']; if (!key || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') return refuse(400, 'Bad Request', 'a WebSocket upgrade is expected');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${createHash('sha1').update(key + WS_GUID).digest('base64')}`, '', ''].join('\r\n'));
    socket.setNoDelay?.(true);
    const state = { socket, closed: false, pending: new Map(), props: {},
      say: value => { if (!state.closed && !socket.destroyed) socket.write(wsFrame(0x1, Buffer.from(JSON.stringify(value)))); },
      send: (kind, id, bytes) => { if (!state.closed && !socket.destroyed) socket.write(binaryFrame(kind, id, bytes)); } };
    labs.add(state);
    const end = () => {
      if (state.closed) return; state.closed = true; labs.delete(state);
      for (const handler of state.pending.values()) handler.gone?.();
      state.pending.clear();
      if (lab === state) { lab = null; for (const host of hosts) host.labGone(); scheduleStop(); }
    };
    const decode = wsDecoder();
    socket.on('data', chunk => {
      let frames; try { frames = decode(chunk); } catch { return socket.destroy(); }
      for (const { opcode, payload } of frames) {
        if (state.closed) return;
        if (opcode === 0x1) { let message; try { message = JSON.parse(payload.toString('utf8')); } catch { continue; } onLabMessage(state, message); }
        else if (opcode === 0x2) { if (payload.length >= 5) state.pending.get(payload.readUInt32BE(1))?.bytes?.(payload[0], payload.subarray(5)); }
        else if (opcode === 0x9) socket.write(wsFrame(0xA, payload));
        else if (opcode === 0x8) { end(); if (!socket.destroyed) socket.end(wsFrame(0x8, Buffer.from([1000 >> 8, 1000 & 255]))); }
      }
    });
    socket.on('error', () => {}); socket.on('close', end);
  }
  async function onLabMessage(state, message) {
    if (message?.t === 'hello') {
      state.props = message.props && typeof message.props === 'object' ? message.props : {};
      if (lab && lab !== state) { const old = lab; old.say({ t: 'replaced' }); for (const host of hosts) host.labGone(); old.socket.end(wsFrame(0x8, Buffer.from([1000 >> 8, 1000 & 255]))); }
      lab = state; clearTimeout(graceTimer); graceTimer = null;
      let where; try { where = await startListening(); } catch (error) { state.say({ t: 'error', code: 'EADDRINUSE', message: error.message }); return; }
      if (lab !== state) return;
      state.say({ t: 'ready', v: ADB_BRIDGE_VERSION, serial: where.serial, adbPort: where.adbPort, consolePort: where.consoleServer ? where.consolePort : null, name, props: deviceProps(name, where.serial, where.consolePort) });
      return;
    }
    const handler = state.pending.get(message?.id); if (handler) handler.message(message);
  }
  function scheduleStop() {
    clearTimeout(graceTimer);
    graceTimer = setTimeout(() => { graceTimer = null; if (!lab) stopListening(); }, graceMs); graceTimer.unref?.();
  }

  // ---- one ADB connection (an adb server) ----
  function hostConnection(socket) {
    socket.setNoDelay(true);
    const streams = new Map();   // device-side id -> stream
    let maxData = MAX_PAYLOAD, connected = false, nextLocal = 1;
    const write = packet => { if (!socket.destroyed) socket.write(packet); };
    const banner = () => bannerOf(name, lab?.props);
    const host = {
      destroy: () => socket.destroy(),
      labGone: () => { for (const stream of [...streams.values()]) stream.abort(); },
    };
    hosts.add(host);

    function makeStream(remote, spec) {
      const stream = { local: nextLocal++, remote, spec, queue: [], queued: 0, inFlight: false, closing: false, closed: false, labId: null, owner: null, v2in: Buffer.alloc(0), sync: null };
      streams.set(stream.local, stream);
      stream.output = bytes => { if (stream.closed || stream.closing || !bytes.length) return; stream.queue.push(bytes); stream.queued += bytes.length; pump(stream); };
      stream.finish = () => { if (stream.closed) return; stream.closing = true; pump(stream); };
      stream.abort = () => { if (stream.closed) return; stream.queue = []; stream.queued = 0; stream.closing = true; stream.inFlight = false; pump(stream); };
      return stream;
    }
    function pump(stream) {
      if (stream.closed || stream.inFlight) return;
      if (stream.queue.length) {
        let chunk = stream.queue.shift();
        while (stream.queue.length && chunk.length + stream.queue[0].length <= maxData) chunk = Buffer.concat([chunk, stream.queue.shift()]);
        if (chunk.length > maxData) { stream.queue.unshift(chunk.subarray(maxData)); chunk = chunk.subarray(0, maxData); }
        stream.queued -= chunk.length; stream.inFlight = true; write(adbPacket(A_WRTE, stream.local, stream.remote, chunk)); return;
      }
      if (stream.closing) closeStream(stream, true);
    }
    function closeStream(stream, tellHost) {
      if (stream.closed) return; stream.closed = true; streams.delete(stream.local);
      if (tellHost) write(adbPacket(A_CLSE, stream.local, stream.remote));
      if (stream.labId !== null && stream.owner) { stream.owner.pending.delete(stream.labId); if (!stream.exited) stream.owner.say({ t: 'close', id: stream.labId }); }
      stream.sync?.cancel();
    }

    function open(remote, service) {
      const spec = parseService(service);
      if (!lab) return write(adbPacket(A_CLSE, 0, remote));   // no lab page: the device has nothing behind it
      const stream = makeStream(remote, spec);
      if (spec.kind === 'sync') { stream.sync = syncSession(stream); write(adbPacket(A_OKAY, stream.local, remote)); return; }
      const owner = lab, id = allocId(); stream.labId = id; stream.owner = owner;
      let accepted = false;
      const timer = setTimeout(() => { if (!accepted) { owner.pending.delete(id); stream.closed = true; streams.delete(stream.local); write(adbPacket(A_CLSE, 0, remote)); } }, OPEN_MS);
      owner.pending.set(id, {
        message: message => {
          if (message.t === 'ok' && !accepted) { accepted = true; clearTimeout(timer); write(adbPacket(A_OKAY, stream.local, remote)); }
          else if (message.t === 'refuse' && !accepted) {
            clearTimeout(timer); owner.pending.delete(id); stream.closed = true; streams.delete(stream.local);
            note({ method: 'ADB', url: `refused: ${service.slice(0, 120)}${message.message ? ` (${String(message.message).slice(0, 120)})` : ''}`, status: 404, error: 'refused', ms: 0 });
            write(adbPacket(A_CLSE, 0, remote));
          }
          else if (message.t === 'exit' && accepted) {
            stream.exited = true; owner.pending.delete(id);
            if (spec.kind === 'shell' && spec.v2) stream.output(shellPacket(3, Buffer.from([u32(message.code) & 0xff])));
            stream.finish();
          }
        },
        bytes: (kind, bytes) => {
          if (!accepted) return;
          if (spec.kind === 'shell' && spec.v2) { if (kind === KIND_OUT || kind === KIND_ERR) stream.output(shellPacket(kind === KIND_OUT ? 1 : 2, bytes)); return; }
          if (kind === KIND_OUT || (kind === KIND_ERR && spec.kind !== 'exec')) stream.output(bytes);
        },
        gone: () => { clearTimeout(timer); if (accepted) stream.abort(); else { stream.closed = true; streams.delete(stream.local); write(adbPacket(A_CLSE, 0, remote)); } },
      });
      owner.say({ t: 'open', id, kind: spec.kind, ...(spec.kind === 'service' ? { service: spec.service } : { command: spec.command }), ...(spec.kind === 'shell' ? { pty: spec.pty, term: spec.term } : {}), ...(spec.kind !== 'service' ? { service } : {}) });
    }
    function hostWrote(stream, data) {
      if (stream.sync) return stream.sync.push(data);
      if (!stream.owner || stream.owner.closed || stream.exited) return;
      if (!(stream.spec.kind === 'shell' && stream.spec.v2)) { stream.owner.send(KIND_IN, stream.labId, data); return; }
      stream.v2in = Buffer.concat([stream.v2in, data]);
      while (stream.v2in.length >= 5) {
        const id = stream.v2in[0], length = stream.v2in.readUInt32LE(1); if (stream.v2in.length < 5 + length) break;
        const body = stream.v2in.subarray(5, 5 + length); stream.v2in = stream.v2in.subarray(5 + length);
        if (id === 0) stream.owner.send(KIND_IN, stream.labId, Buffer.from(body));
        else if (id === 4) stream.owner.say({ t: 'eof', id: stream.labId });
        else if (id === 5) { const size = /^(\d+)x(\d+)/.exec(body.toString('latin1')); if (size) stream.owner.say({ t: 'window', id: stream.labId, rows: Number(size[1]), cols: Number(size[2]) }); }
      }
    }

    // the sync protocol of one stream: requests are read in order, one at a time (the host waits for each answer, except the data of a SEND it streams)
    function syncSession(stream) {
      let buffer = Buffer.alloc(0), busy = false, cancelled = false, sending = null;
      const reply = bytes => stream.output(bytes);
      const ask = (request, data = null) => new Promise((resolve, reject) => {
        const owner = lab; if (!owner) return reject(new Error('the lab page is not connected'));
        const id = allocId(); let chunks = [], expected = null, got = 0, answer = null;
        const timer = setTimeout(() => { owner.pending.delete(id); reject(new Error('the lab did not answer')); }, FILE_MS);
        const settle = () => { clearTimeout(timer); owner.pending.delete(id); resolve({ ...answer, data: expected === null ? null : Buffer.concat(chunks) }); };
        owner.pending.set(id, {
          message: message => {
            if (message.t !== 'file') return;
            if (!message.ok) { clearTimeout(timer); owner.pending.delete(id); return reject(new Error(String(message.message ?? 'failed'))); }
            answer = message;
            if (request.op === 'read') { expected = u32(message.size); if (got >= expected) settle(); } else settle();
          },
          bytes: (kind, bytes) => { if (kind !== KIND_OUT || request.op !== 'read') return; chunks.push(Buffer.from(bytes)); got += bytes.length; if (expected !== null && got >= expected) settle(); },
          gone: () => { clearTimeout(timer); reject(new Error('the lab page left')); },
        });
        owner.say({ t: 'file', id, ...request });
        if (data) for (let at = 0; at < data.length; at += SYNC_DATA) owner.send(KIND_IN, id, data.subarray(at, at + SYNC_DATA));
      });
      async function step() {
        if (busy || cancelled) return;
        while (!cancelled) {
          if (sending) {
            if (buffer.length < 8) return;
            const id = buffer.toString('latin1', 0, 4), value = buffer.readUInt32LE(4);
            if (id === 'DATA') {
              if (buffer.length < 8 + value) return;
              sending.size += value;
              if (sending.size > MAX_FILE) sending.failed = 'file over 1 GiB';
              else sending.chunks.push(Buffer.from(buffer.subarray(8, 8 + value)));
              buffer = buffer.subarray(8 + value); continue;
            }
            if (id !== 'DONE') { reply(syncFail(`unexpected ${id} during SEND`)); sending = null; stream.finish(); return; }
            buffer = buffer.subarray(8);
            const file = sending; sending = null;
            if (file.failed) { reply(syncFail(file.failed)); continue; }
            busy = true;
            try { await ask({ op: 'write', path: file.path, mode: file.mode, mtime: value, size: file.size }, Buffer.concat(file.chunks)); reply(syncHeader('OKAY', 0)); note({ method: 'ADB', url: `push ${file.path} (${file.size} bytes)`, status: 200, ms: Date.now() - file.started }); }
            catch (error) { reply(syncFail(error.message)); }
            busy = false; continue;
          }
          if (buffer.length < 8) return;
          const id = buffer.toString('latin1', 0, 4), length = buffer.readUInt32LE(4);
          if (id === 'QUIT') { buffer = buffer.subarray(8); stream.finish(); return; }
          if (length > 4096) { reply(syncFail(`${id}: path too long`)); stream.finish(); return; }
          if (buffer.length < 8 + length) return;
          const text = buffer.toString('utf8', 8, 8 + length); buffer = buffer.subarray(8 + length);
          if (id === 'SEND') {
            const comma = text.lastIndexOf(','), path = comma >= 0 ? text.slice(0, comma) : text, mode = comma >= 0 ? Number(text.slice(comma + 1)) || 0o100644 : 0o100644;
            sending = { path, mode, chunks: [], size: 0, failed: null, started: Date.now() }; continue;
          }
          busy = true;
          try {
            if (id === 'STAT') {
              let answer = null; try { answer = await ask({ op: 'stat', path: text }); } catch { answer = null; }
              const out = Buffer.alloc(16); out.write('STAT', 0, 'latin1');
              if (answer) { out.writeUInt32LE(u32(answer.mode), 4); out.writeUInt32LE(u32(answer.size), 8); out.writeUInt32LE(u32(answer.mtime), 12); }
              reply(out);
            } else if (id === 'LIST') {
              let entries = []; try { entries = (await ask({ op: 'list', path: text })).entries ?? []; } catch { entries = []; }
              for (const entry of Array.isArray(entries) ? entries : []) {
                const entryName = Buffer.from(String(entry?.name ?? '')); if (!entryName.length) continue;
                const head = Buffer.alloc(20); head.write('DENT', 0, 'latin1'); head.writeUInt32LE(u32(entry.mode), 4); head.writeUInt32LE(u32(entry.size), 8); head.writeUInt32LE(u32(entry.mtime), 12); head.writeUInt32LE(entryName.length, 16);
                reply(Buffer.concat([head, entryName]));
              }
              const done = Buffer.alloc(20); done.write('DONE', 0, 'latin1'); reply(done);
            } else if (id === 'RECV') {
              try {
                const started = Date.now(), { data } = await ask({ op: 'read', path: text });
                for (let at = 0; at < data.length; at += SYNC_DATA) { const part = data.subarray(at, at + SYNC_DATA); reply(Buffer.concat([syncHeader('DATA', part.length), part])); }
                reply(syncHeader('DONE', 0)); note({ method: 'ADB', url: `pull ${text} (${data.length} bytes)`, status: 200, ms: Date.now() - started });
              } catch (error) { reply(syncFail(error.message)); }
            } else { reply(syncFail(`sync request ${id} is not supported`)); busy = false; stream.finish(); return; }
          } finally { busy = false; }
        }
      }
      return { push: data => { buffer = Buffer.concat([buffer, data]); step(); }, cancel: () => { cancelled = true; } };
    }

    const decode = adbDecoder();
    socket.on('data', chunk => {
      let packets; try { packets = decode(chunk); } catch { return socket.destroy(); }
      for (const { command, arg0, arg1, data } of packets) {
        if (command === A_CNXN) {
          maxData = Math.max(4096, Math.min(arg1 || MAX_PAYLOAD, MAX_PAYLOAD));
          if (connected) for (const stream of [...streams.values()]) closeStream(stream, false);   // a new CNXN restarts the connection
          connected = true; write(adbPacket(A_CNXN, A_VERSION, MAX_PAYLOAD, banner())); continue;
        }
        if (!connected) continue;   // nothing before the host's CNXN (the device asks for no AUTH, as an emulator with ro.adb.secure=0)
        if (command === A_OPEN) open(arg0, data.toString('utf8').replace(/\0+$/, ''));
        else if (command === A_WRTE) { const stream = streams.get(arg1); write(adbPacket(stream ? A_OKAY : A_CLSE, stream ? stream.local : 0, arg0)); if (stream) hostWrote(stream, data); }
        else if (command === A_OKAY) { const stream = streams.get(arg1); if (stream) { if (stream.remote !== arg0) stream.remote = arg0; stream.inFlight = false; pump(stream); } }
        else if (command === A_CLSE) { const stream = streams.get(arg1); if (stream) closeStream(stream, false); }
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => { hosts.delete(host); for (const stream of [...streams.values()]) closeStream(stream, false); });
  }

  // ---- the emulator console (adb emu ..., Android Studio's avd name) ----
  function consoleConnection(socket) {
    let buffer = '';
    const line = text => { if (!socket.destroyed) socket.write(text); };
    line('Android Console: type \'help\' for a list of commands\r\nOK\r\n');
    const handle = async command => {
      const words = command.trim().split(/\s+/), head = (words[0] ?? '').toLowerCase();
      if (!head) return;
      if (head === 'quit' || head === 'exit') return socket.end();
      if (head === 'auth') return line('OK\r\n');
      if (head === 'ping') return line('I am alive!\r\nOK\r\n');
      if (head === 'help') return line('Android console commands of APK Lab (the device is a lab page):\r\n    avd name|status|id\r\n    ping\r\n    quit|exit\r\n    other commands are passed to the lab page (geo, rotate, power, sms ...)\r\nOK\r\n');
      if (head === 'avd' && (words[1] === 'name' || words[1] === 'id')) return line(`${name}\r\nOK\r\n`);
      if (head === 'avd' && words[1] === 'status') return line(`virtual device is ${lab ? 'running' : 'waiting for the lab page'}\r\nOK\r\n`);
      if (head === 'kill') return line('KO: APK-LAB is a lab page in a browser: close the page to stop it\r\n');
      const owner = lab; if (!owner) return line('KO: the lab page is not connected\r\n');
      const id = allocId();
      const answer = await new Promise(resolve => {
        const timer = setTimeout(() => { owner.pending.delete(id); resolve({ ok: false, text: 'the lab page did not answer' }); }, CONSOLE_MS);
        owner.pending.set(id, { message: message => { if (message.t !== 'console') return; clearTimeout(timer); owner.pending.delete(id); resolve(message); }, gone: () => { clearTimeout(timer); resolve({ ok: false, text: 'the lab page left' }); } });
        owner.say({ t: 'console', id, command: command.trim() });
      });
      const text = String(answer.text ?? '').replace(/\r?\n/g, '\r\n');
      if (answer.ok) line(`${text}${text && !text.endsWith('\r\n') ? '\r\n' : ''}OK\r\n`); else line(`KO: ${text.replace(/\r\n/g, ' ') || 'unknown command, try \'help\''}\r\n`);
    };
    let chain = Promise.resolve();
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      let at; while ((at = buffer.indexOf('\n')) >= 0) { const command = buffer.slice(0, at).replace(/\r$/, ''); buffer = buffer.slice(at + 1); chain = chain.then(() => handle(command)).catch(() => {}); }
    });
    socket.on('error', () => {});
  }

  return {
    channel,
    status: () => ({ name, lab: !!lab, serial: listening?.serial ?? null, adbPort: listening?.adbPort ?? null, consolePort: listening?.consoleServer ? listening.consolePort : null, hosts: hosts.size }),
    close: () => { if (closed) return; closed = true; clearTimeout(graceTimer); for (const state of [...labs]) state.socket.destroy(); stopListening(); },
  };
}

module.exports = { ADB_BRIDGE_VERSION, DEFAULT_NAME, createAdbBridge, parseService, adbPacket, adbDecoder, bannerOf, deviceProps, notifyAdbServer };

})(module, module.exports); return module.exports; })();
const { createSimctlBridge, DEFAULT_NAME: DEFAULT_IOS_DEVICE_NAME } = (() => { const module = { exports: {} }; (function (module, exports) {
'use strict';
// The iOS Browser Lab's virtual device as an iOS Simulator for `xcrun simctl` (bridge protocol 1, since 0.9.0).
//
// While an iOS Browser Lab page is connected to the WebSocket channel `/simctl`, the relay exposes that virtual device to the local `xcrun` shim (scripts/simctl-cli.mjs):
// `xcrun simctl list devices` lists `IOS-LAB (<UDID>) (Booted)` alongside any real Apple simulators, and every `xcrun simctl` command targeting `booted`, the device's UDID or
// its name (`install`, `launch`, `terminate`, `uninstall`, `listapps`, `openurl`, `io screenshot`, `ui appearance`, `spawn log show` ...) is forwarded to the lab page over this
// channel. When the last lab page leaves, the device stays for a short grace (a reload) and then goes away.
//
// The channel: a WebSocket from the lab page to ws://127.0.0.1:<relay port>/simctl (the relay's Origin rule). Text messages are JSON; binary messages are [kind u8][id u32 BE][bytes]:
//   kind 1 relay -> lab: input file bytes (for `install <app.ipa|.zip|.app>`)
//   kind 2 lab -> relay: output file bytes (for `io booted screenshot <file.png>`)
//   lab -> relay  {"t":"hello","v":1,"device":{"name":"iPhone 16 Pro","runtime":"iOS 27.2","systemVersion":"27.2"}}
//   relay -> lab  {"t":"ready","v":1,"udid":"1051AB00-0000-4000-8000-000000000001","name":"IOS-LAB","runtime":"iOS 27.2"}
//   relay -> lab  {"t":"replaced"}                                                     another lab page took the simulator over; this channel is closed next
//   relay -> lab  {"t":"exec","id":1,"args":["listapps","booted"],"file":{"name":"App.ipa","size":12345}}  (+ `size` bytes in kind 1 frames if `file` is set)
//   lab -> relay  {"t":"result","id":1,"code":0,"stdout":"...","stderr":"...","file":{"name":"screen.png","size":6789}}  (+ `size` bytes in kind 2 frames if `file` is set)
//
// Local CLI endpoint: `POST /simctl/exec` on 127.0.0.1 only, with no Origin header (never reachable from a browser page). Body is JSON `{ args: string[], cwd?: string }`.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const SIMCTL_BRIDGE_VERSION = 1;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const KIND_IN = 1, KIND_OUT = 2;
const EXEC_MS = 180000, GRACE_MS = 8000;
const MAX_FILE = 1024 * 1024 * 1024, CHUNK_SIZE = 64 * 1024;
const DEFAULT_NAME = 'IOS-LAB';
const DEFAULT_UDID = '1051AB00-0000-4000-8000-000000000001';
const DEFAULT_RUNTIME = 'iOS 27.2';

// ---- WebSocket frames (same as relay.cjs / adb.cjs, kept self-contained) ----
function wsFrame(opcode, payload) {
  const n = payload.length, head = n < 126 ? 2 : n < 65536 ? 4 : 10, out = Buffer.alloc(head + n);
  out[0] = 0x80 | opcode; if (n < 126) out[1] = n; else if (n < 65536) { out[1] = 126; out.writeUInt16BE(n, 2); } else { out[1] = 127; out.writeUInt32BE(Math.floor(n / 0x100000000), 2); out.writeUInt32BE(n >>> 0, 6); }
  payload.copy(out, head); return out;
}
function wsDecoder() {
  let buffer = Buffer.alloc(0), parts = null, partsOpcode = 0;
  return chunk => {
    buffer = Buffer.concat([buffer, chunk]); const out = [];
    for (;;) {
      if (buffer.length < 2) break;
      const fin = (buffer[0] & 0x80) !== 0, opcode = buffer[0] & 0x0f, masked = (buffer[1] & 0x80) !== 0; let length = buffer[1] & 0x7f, at = 2;
      if (length === 126) { if (buffer.length < 4) break; length = buffer.readUInt16BE(2); at = 4; } else if (length === 127) { if (buffer.length < 10) break; length = buffer.readUInt32BE(2) * 0x100000000 + buffer.readUInt32BE(6); at = 10; }
      const mask = at; if (masked) at += 4; if (buffer.length < at + length) break;
      const payload = Buffer.from(buffer.subarray(at, at + length)); if (masked) for (let i = 0; i < length; i++) payload[i] ^= buffer[mask + (i & 3)];
      buffer = buffer.subarray(at + length);
      if (opcode >= 0x8) { out.push({ opcode, payload }); continue; }
      if (opcode === 0) parts?.push(payload); else { parts = [payload]; partsOpcode = opcode; }
      if (fin && parts) { out.push({ opcode: partsOpcode, payload: Buffer.concat(parts) }); parts = null; }
    }
    return out;
  };
}
const binaryFrame = (kind, id, bytes) => { const payload = Buffer.allocUnsafe(5 + bytes.length); payload[0] = kind; payload.writeUInt32BE(id >>> 0, 1); bytes.copy(payload, 5); return wsFrame(0x2, payload); };
const cleanName = value => String(value ?? '').replace(/[\r\n\0]/g, ' ').trim().slice(0, 64);

/** Turns a human runtime label ("iOS 27.2") into CoreSimulator's runtime identifier ("com.apple.CoreSimulator.SimRuntime.iOS-27-2"). */
function runtimeIdentifierOf(runtime) {
  const text = String(runtime || DEFAULT_RUNTIME).trim();
  if (text.startsWith('com.apple.CoreSimulator.SimRuntime.')) return text;
  const match = /^([A-Za-z]+)\s+([0-9]+(?:\.[0-9]+)*)$/.exec(text);
  if (match) return `com.apple.CoreSimulator.SimRuntime.${match[1]}-${match[2].replace(/\./g, '-')}`;
  return `com.apple.CoreSimulator.SimRuntime.${text.replace(/[^A-Za-z0-9]+/g, '-')}`;
}

/** Reads an `.ipa`, `.zip`, or `.app` bundle directory from disk into `{ name, bytes }` for `simctl install`. */
function readInstallable(filePath, cwd) {
  const resolved = path.resolve(cwd || process.cwd(), String(filePath));
  let stat;
  try { stat = fs.statSync(resolved); } catch (error) { throw new Error(`cannot read ${filePath}: ${error.message}`); }
  if (stat.isDirectory()) {
    if (!/\.app\/?$/i.test(resolved)) throw new Error(`${filePath} is a directory; expected a .app bundle, .ipa or .zip`);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-lab-simctl-'));
    const zipPath = path.join(tmpDir, `${path.basename(resolved)}.zip`);
    try {
      const cmd = process.platform === 'darwin'
        ? spawnSync('ditto', ['-c', '-k', '--keepParent', resolved, zipPath], { encoding: 'utf8' })
        : spawnSync('zip', ['-r', '-q', zipPath, path.basename(resolved)], { cwd: path.dirname(resolved), encoding: 'utf8' });
      if (cmd.status !== 0) throw new Error((cmd.stderr || cmd.error?.message || 'could not archive .app bundle').trim());
      const zipStat = fs.statSync(zipPath);
      if (zipStat.size > MAX_FILE) throw new Error('app archive exceeds 1 GiB');
      return { name: `${path.basename(resolved)}.zip`, bytes: fs.readFileSync(zipPath) };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
  if (!stat.isFile()) throw new Error(`${filePath} is not a file or .app bundle`);
  if (stat.size > MAX_FILE) throw new Error('app file exceeds 1 GiB');
  return { name: path.basename(resolved), bytes: fs.readFileSync(resolved) };
}

/**
 * The bridge: `channel(req, socket)` takes the lab's WebSocket upgrade on `/simctl`, `exec({ args, file })` runs a simctl command on the connected lab,
 * `handleHttpExec(req, res)` serves local CLI requests (`POST /simctl/exec`), `status()` reports the simulator state, `close()` ends it all.
 */
function createSimctlBridge({ allowed, name = DEFAULT_NAME, udid = DEFAULT_UDID, note = () => {}, graceMs = GRACE_MS } = {}) {
  name = cleanName(name) || DEFAULT_NAME;
  let lab = null;            // { socket, say, send, closed, pending: Map id -> handler, device }
  let active = false;        // true while lab is connected or within grace period
  let graceTimer = null, nextId = 1, closed = false;
  const labs = new Set();
  const allocId = () => { const id = nextId; nextId = nextId >= 0x7fffffff ? 1 : nextId + 1; return id; };

  function isTargetMatch(target) {
    if (!target) return false;
    const t = String(target);
    return t === 'booted' || t.toLowerCase() === udid.toLowerCase() || t === name;
  }

  function channel(req, socket) {
    const origin = req.headers.origin ?? '';
    const refuse = (status, text, message) => { socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${message}`); };
    if (!allowed.has(origin)) return refuse(403, 'Forbidden', `origin not allowed: ${origin || '(none)'}`);
    const key = req.headers['sec-websocket-key']; if (!key || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') return refuse(400, 'Bad Request', 'a WebSocket upgrade is expected');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${createHash('sha1').update(key + WS_GUID).digest('base64')}`, '', ''].join('\r\n'));
    socket.setNoDelay?.(true);
    const state = { socket, closed: false, pending: new Map(), device: { name, runtime: DEFAULT_RUNTIME },
      say: value => { if (!state.closed && !socket.destroyed) socket.write(wsFrame(0x1, Buffer.from(JSON.stringify(value)))); },
      send: (kind, id, bytes) => { if (!state.closed && !socket.destroyed) socket.write(binaryFrame(kind, id, bytes)); } };
    labs.add(state);
    const end = () => {
      if (state.closed) return; state.closed = true; labs.delete(state);
      for (const handler of state.pending.values()) handler.gone?.();
      state.pending.clear();
      if (lab === state) {
        lab = null;
        clearTimeout(graceTimer);
        graceTimer = setTimeout(() => { graceTimer = null; if (!lab) active = false; }, graceMs);
        graceTimer.unref?.();
      }
    };
    const decode = wsDecoder();
    socket.on('data', chunk => {
      let frames; try { frames = decode(chunk); } catch { return socket.destroy(); }
      for (const { opcode, payload } of frames) {
        if (state.closed) return;
        if (opcode === 0x1) { let message; try { message = JSON.parse(payload.toString('utf8')); } catch { continue; } onLabMessage(state, message); }
        else if (opcode === 0x2) { if (payload.length >= 5) state.pending.get(payload.readUInt32BE(1))?.bytes?.(payload[0], payload.subarray(5)); }
        else if (opcode === 0x9) socket.write(wsFrame(0xA, payload));
        else if (opcode === 0x8) { end(); if (!socket.destroyed) socket.end(wsFrame(0x8, Buffer.from([1000 >> 8, 1000 & 255]))); }
      }
    });
    socket.on('error', () => {}); socket.on('close', end);
  }

  function onLabMessage(state, message) {
    if (message?.t === 'hello') {
      const dev = message.device && typeof message.device === 'object' ? message.device : {};
      state.device = {
        name: cleanName(dev.name) || name,
        runtime: cleanName(dev.runtime) || DEFAULT_RUNTIME,
        ...(dev.systemVersion ? { systemVersion: cleanName(dev.systemVersion) } : {}),
      };
      if (lab && lab !== state) {
        const old = lab;
        old.say({ t: 'replaced' });
        old.socket.end(wsFrame(0x8, Buffer.from([1000 >> 8, 1000 & 255])));
      }
      lab = state; active = true; clearTimeout(graceTimer); graceTimer = null;
      note({ method: 'SIMCTL', url: `simctl simulator ${name} (${udid})`, status: 200, ms: 0 });
      state.say({ t: 'ready', v: SIMCTL_BRIDGE_VERSION, udid, name, runtime: state.device.runtime });
      return;
    }
    const handler = state.pending.get(message?.id);
    if (handler) handler.message(message);
  }

  /** Runs a simctl command on the connected lab page. */
  function exec({ args, file = null, timeoutMs = EXEC_MS }) {
    return new Promise((resolve, reject) => {
      const owner = lab;
      if (!owner) return reject(new Error('iOS Browser Lab page is not connected'));
      const id = allocId();
      let result = null, expected = null, got = 0;
      const chunks = [];
      const timer = setTimeout(() => { owner.pending.delete(id); reject(new Error('iOS Browser Lab did not answer in time')); }, timeoutMs);
      const settle = () => {
        clearTimeout(timer); owner.pending.delete(id);
        resolve({
          code: Number.isInteger(result.code) ? result.code : 0,
          stdout: String(result.stdout ?? ''),
          stderr: String(result.stderr ?? ''),
          file: result.file ? { name: String(result.file.name || 'output.bin'), bytes: Buffer.concat(chunks) } : null,
        });
      };
      owner.pending.set(id, {
        message: message => {
          if (message.t !== 'result') return;
          result = message;
          if (message.file && Number(message.file.size) > 0) {
            expected = Number(message.file.size);
            if (got >= expected) settle();
          } else settle();
        },
        bytes: (kind, bytes) => {
          if (kind !== KIND_OUT) return;
          chunks.push(Buffer.from(bytes));
          got += bytes.length;
          if (expected !== null && got >= expected) settle();
        },
        gone: () => { clearTimeout(timer); reject(new Error('iOS Browser Lab page disconnected')); },
      });
      owner.say({ t: 'exec', id, args, ...(file ? { file: { name: file.name, size: file.bytes.length } } : {}) });
      if (file?.bytes?.length) {
        for (let at = 0; at < file.bytes.length; at += CHUNK_SIZE) owner.send(KIND_IN, id, file.bytes.subarray(at, at + CHUNK_SIZE));
      }
    });
  }

  /** Handles `POST /simctl/exec` from the local `xcrun` shim CLI. */
  async function handleHttpExec(req, res) {
    const replyJson = (status, body) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') return replyJson(403, { code: 1, stdout: '', stderr: 'simctl: forbidden host' });
    if (req.headers.origin) return replyJson(403, { code: 1, stdout: '', stderr: 'simctl: browser requests are not allowed on /simctl/exec' });
    if (req.method !== 'POST') return replyJson(405, { code: 1, stdout: '', stderr: 'simctl: method not allowed' });
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) return replyJson(413, { code: 1, stdout: '', stderr: 'simctl: request too large' }); chunks.push(chunk); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return replyJson(400, { code: 64, stdout: '', stderr: 'simctl: invalid JSON body' }); }
    const rawArgs = Array.isArray(body?.args) ? body.args.map(String) : null;
    const cwd = typeof body?.cwd === 'string' && body.cwd ? body.cwd : process.cwd();
    if (!rawArgs || !rawArgs.length) return replyJson(400, { code: 64, stdout: '', stderr: 'simctl: args array is required' });
    if (!lab) return replyJson(503, { code: 1, stdout: '', stderr: 'simctl: iOS Browser Lab is not connected' });

    const started = Date.now();
    const args = [...rawArgs];
    const [command, target] = args;
    // Normalize the simulator selector (UDID or name) to 'booted' for the lab's simctl interpreter.
    if (target && isTargetMatch(target)) args[1] = 'booted';

    let inputFile = null;
    let screenshotOut = null;
    if (command === 'install' && args.length === 3) {
      try { inputFile = readInstallable(args[2], cwd); }
      catch (error) { return replyJson(200, { code: 1, stdout: '', stderr: `simctl: ${error.message}\n` }); }
      args[2] = inputFile.name;
    } else if (command === 'io' && args[2] === 'screenshot') {
      screenshotOut = args[3] || 'screen.png';
      args[3] = screenshotOut === '-' ? 'screen.png' : path.basename(screenshotOut);
    }

    try {
      const result = await exec({ args, file: inputFile });
      let stdout = result.stdout, stderr = result.stderr, stdoutBase64 = null;
      if (screenshotOut && result.code === 0 && result.file?.bytes) {
        if (screenshotOut === '-') {
          stdout = '';
          stdoutBase64 = result.file.bytes.toString('base64');
        } else {
          const outPath = path.resolve(cwd, screenshotOut);
          fs.writeFileSync(outPath, result.file.bytes);
          stdout = `Wrote screenshot to: ${outPath}\n`;
        }
      }
      note({ method: 'SIMCTL', url: `simctl ${rawArgs.join(' ').slice(0, 120)}`, status: result.code === 0 ? 200 : 500, ...(result.code !== 0 ? { error: `exit ${result.code}` } : {}), ms: Date.now() - started });
      return replyJson(200, { code: result.code, stdout, stderr, ...(stdoutBase64 ? { stdoutBase64 } : {}) });
    } catch (error) {
      note({ method: 'SIMCTL', url: `simctl ${rawArgs.join(' ').slice(0, 120)}`, status: 502, error: 'failed', ms: Date.now() - started });
      return replyJson(200, { code: 1, stdout: '', stderr: `simctl: ${error.message}\n` });
    }
  }

  return {
    channel,
    exec,
    handleHttpExec,
    status: () => {
      const runtime = lab?.device?.runtime ?? DEFAULT_RUNTIME;
      return {
        name,
        udid,
        lab: !!lab,
        active: active || !!lab,
        runtime,
        runtimeIdentifier: runtimeIdentifierOf(runtime),
        deviceName: lab?.device?.name ?? name,
      };
    },
    close: () => { if (closed) return; closed = true; clearTimeout(graceTimer); for (const state of [...labs]) state.socket.destroy(); lab = null; active = false; },
  };
}

module.exports = { SIMCTL_BRIDGE_VERSION, DEFAULT_NAME, DEFAULT_UDID, DEFAULT_RUNTIME, createSimctlBridge, runtimeIdentifierOf, readInstallable };

})(module, module.exports); return module.exports; })();
const { readFileSync, statSync } = fs;

const VERSION = '0.8.1';
const RECENT = 50;
const DEFAULT_ORIGINS = ['https://madmax-dev-br.github.io', 'http://127.0.0.1:8765', 'http://localhost:8765'];
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'host', 'content-length', 'expect']);
const FROM_BROWSER = new Set(['origin', 'referer', 'cookie', 'accept-encoding', 'user-agent']);   // the browser's own values (the app's, if it set them, come as x-apkweb-*)
const RESPONSE_DROP = new Set(['transfer-encoding', 'connection', 'keep-alive', 'set-cookie']);   // Content-Encoding stays: the browser decodes the body as it would from the server itself
const MAX_BODY = 32 * 1024 * 1024;
const NO_IDENTITY_CODE = 'APKWEB_RELAY_NO_CLIENT_IDENTITY', FEATURES = 'client-identity';
const DEFAULT_PORT = 8787, RELAY_NAME = 'apk-lab-relay';
const PLATFORMS = ['android', 'ios', 'both', 'none'], DEFAULT_PLATFORM = 'none';
const IOS_ORIGINS = ['http://127.0.0.1:8771', 'http://localhost:8771', 'http://127.0.0.1:8080', 'http://localhost:8080'];   // a local copy of iOS Browser Lab (serve.mjs 8771 or serve-local.mjs 8080); the published one shares the Android lab's origin
/** The platforms a --platform choice serves: 'both' -> ['android', 'ios'], 'none' -> []. */
const platformsOf = choice => choice === 'both' ? ['android', 'ios'] : choice === 'android' || choice === 'ios' ? [choice] : [];
const ENDPOINTS = new Set(['hello', 'mux', 'webview', 'tcp', 'adb', 'simctl']), SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;
/**
 * What a path asks for: 'request' (/ with ?url=...), 'hello', 'mux', 'webview', 'tcp', or null. An address from an older relay carried a token as its first segment
 * (/<token>/?url=, /<token>/mux ...): that segment is accepted and ignored, so a Proxy address saved before keeps working.
 */
function relayRoute(pathname) {
  const parts = String(pathname ?? '').split('/').slice(1);   // '/a/b' -> ['a', 'b']; '/' -> ['']
  if (parts.length === 1) return parts[0] === '' ? 'request' : ENDPOINTS.has(parts[0]) ? parts[0] : SEGMENT.test(parts[0]) ? 'request' : null;
  if (parts.length === 2 && SEGMENT.test(parts[0]) && !ENDPOINTS.has(parts[0])) return parts[1] === '' ? 'request' : ENDPOINTS.has(parts[1]) ? parts[1] : null;
  return null;
}


/**
 * The relay as an http.Server (not listening yet). `origins`: the page origins allowed to use it `port`: for the status page's texts. `server.recent` keeps the last requests (method, target, status, time) for the page. Upstream requests go through node:http(s), not fetch: fetch adds headers of its own (Sec-Fetch-Mode, Accept-Language ...) that the app
 * never sent; here the target sees exactly the app's request.
 */
function createRelay({ origins = DEFAULT_ORIGINS, timeoutMs = 60000, ca: caOption = null, lookup = null, port = DEFAULT_PORT, platform = DEFAULT_PLATFORM, adb: adbOptions = {}, simctl: simctlOptions = {} } = {}) {
  const platforms = platformsOf(platform);
  const ca = typeof caOption === 'function' ? caOption : () => caOption;   // a function is asked at every connection (caFromFiles: a changed --ca file takes effect without a restart)
  const allowed = new Set(origins.map(origin => origin.replace(/\/$/, '')));
  const identities = new Map();   // 'host:port' -> { key, cert } (PEM) and its id, the device's client identity for that destination, in memory only
  const agents = keepAliveAgents();   // upstream connections kept alive per destination, for the per-request path and the channel alike
  const transport = { agents, ...(lookup ? { lookup: nodeLookup(lookup) } : {}) };   // lookup: the name resolver of the upstream connections (tests answer it locally; Node's dns.lookup otherwise)
  const recent = [];
  const note = item => { recent.push({ at: Date.now(), ...item }); if (recent.length > RECENT) recent.splice(0, recent.length - RECENT); };
  const cors = (origin, res, extra = {}) => { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); for (const [name, value] of Object.entries(extra)) res.setHeader(name, value); };
  const fail = (res, status, message) => { res.statusCode = status; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(message); };
  const server = http.createServer(async (req, res) => {
    if (webview.owns(req)) return webview.serve(req, res);   // a WebView document (http://<label>.localhost:<port>/...): src/webview.cjs
    const origin = req.headers.origin ?? '';
    const url = new URL(req.url, 'http://relay.invalid'), route = relayRoute(url.pathname);
    // local xcrun simctl shim endpoint (127.0.0.1 only, no browser Origin)
    if (url.pathname === '/simctl/exec') {
      if (simctl) return simctl.handleHttpExec(req, res);
      return fail(res, 404, 'the iOS simulator bridge is off: start the relay with --platform ios');
    }
    // the status page and its data: only to this computer's own names (a site that rebinds its domain to 127.0.0.1 gets nothing). A relayed request is the same path with ?url=
    if ((url.pathname === '/' && !url.searchParams.has('url')) || url.pathname === '/status.json') {
      const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
      if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') return fail(res, 403, 'forbidden host');
      if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'method not allowed');
      res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'");
      if (url.pathname === '/status.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ version: VERSION, platforms, channels: sessions.size, adb: adb ? adb.status() : null, simctl: simctl ? simctl.status() : null, recent })); }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(statusPage({ port, adb: !!adb, simctl: !!simctl }));
    }
    if (route !== 'request' && route !== 'hello') return fail(res, 404, 'unknown path');
    if (!allowed.has(origin)) return fail(res, 403, `origin not allowed: ${origin || '(none)'}; start the relay with --origin ${origin || '<origin>'}`);
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {   // the browser's preflight
      cors(origin, res, { 'Access-Control-Allow-Methods': req.headers['access-control-request-method'], 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '', 'Access-Control-Max-Age': '600', ...(req.headers['access-control-request-private-network'] ? { 'Access-Control-Allow-Private-Network': 'true' } : {}) });
      res.statusCode = 204; return res.end();
    }
    if (route === 'hello') {   // the lab's detection (src/relay-detect.js): this is the APK Lab Relay, and what it has
      cors(origin, res); res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
      return res.end(JSON.stringify({ relay: RELAY_NAME, version: VERSION, features: ['client-identity', 'mux', 'webview', 'tcp', ...(adb ? ['adb'] : []), ...(simctl ? ['simctl'] : [])], platforms, ...(adb ? { adb: adb.status() } : {}), ...(simctl ? { simctl: simctl.status() } : {}) }));
    }
    const target = url.searchParams.get('url'), started = Date.now();
    let parsed; try { parsed = new URL(target ?? ''); } catch { cors(origin, res); return fail(res, 400, 'missing or invalid url parameter'); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') { cors(origin, res); return fail(res, 400, `unsupported scheme ${parsed.protocol}`); }
    const features = { 'x-apkweb-relay-features': FEATURES, 'Access-Control-Expose-Headers': 'x-apkweb-relay-features' };   // "this relay keeps client identities" (the lab sends a key to no other)
    if (url.searchParams.get('client-identity') === 'forget-all' && req.method === 'POST') { identities.clear(); cors(origin, res, features); res.statusCode = 204; return res.end(); }   // a new lab session: the identities of the previous one are gone
    if (url.searchParams.get('client-identity') === '1') {
      if (req.method !== 'POST' || parsed.protocol !== 'https:') { cors(origin, res); return fail(res, 400, 'a client identity is POSTed for an https:// destination'); }
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) { cors(origin, res); return fail(res, 413, 'client identity over 1 MiB'); } chunks.push(chunk); }
      let identity; try { identity = parseIdentity(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (error) { cors(origin, res); return fail(res, 400, `invalid client identity: ${error.message}`); }
      const where = destination(parsed.hostname, parsed.port || '443');
      if (identity) identities.set(where, identity); else identities.delete(where);
      cors(origin, res, features); res.statusCode = 204; return res.end();
    }
    const shown = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;   // the list keeps no query string (it may carry keys or tokens)
    const relayError = (code, message) => { note({ method: req.method, url: shown, status: 502, error: code, ms: Date.now() - started }); cors(origin, res, { 'x-apkweb-relay-error-code': code, 'x-apkweb-relay-error': message.replace(/[\r\n]+/g, ' ').slice(0, 300), 'Access-Control-Expose-Headers': 'x-apkweb-relay-error-code, x-apkweb-relay-error' }); fail(res, 502, `${code}: ${message}`); };
    const missing = missingIdentity(identities, url.searchParams, parsed.protocol === 'https:' ? destination(parsed.hostname, parsed.port || '443') : null);
    if (missing) { req.resume(); return relayError(NO_IDENTITY_CODE, missing); }
    const headers = upstreamHeaders(Object.entries(req.headers));
    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) { cors(origin, res); return fail(res, 413, 'request body over 32 MiB'); } chunks.push(chunk); }
      body = Buffer.concat(chunks);
    }
    let response;
    try { response = await send(parsed, req.method, headers, body, timeoutMs, 0, identities, ca, { ...transport, identityKey: url.searchParams.get('client-identity-key') }); }
    catch (error) { return relayError(error?.code ?? 'EFETCH', String(error?.message ?? error)); }
    const exposed = [];
    for (const [name, value] of Object.entries(response.headers)) { const lower = name.toLowerCase(); if (RESPONSE_DROP.has(lower) || lower.startsWith('access-control-')) continue; res.setHeader(name, value); exposed.push(name); }
    const cookies = response.headers['set-cookie'] ?? [];
    if (cookies.length) { res.setHeader('x-apkweb-set-cookie', JSON.stringify(cookies)); exposed.push('x-apkweb-set-cookie'); }
    cors(origin, res, exposed.length ? { 'Access-Control-Expose-Headers': exposed.join(', ') } : {});
    res.statusCode = response.statusCode; res.statusMessage = response.statusMessage || res.statusMessage;
    note({ method: req.method, url: shown, status: response.statusCode, ms: Date.now() - started });
    if (req.method === 'HEAD') { response.resume(); return res.end(); }
    response.on('error', () => res.destroy()).pipe(res);
  });
  const sessions = new Set();   // the open channels, so close() ends them (a WebSocket is not an HTTP request the server would wait for)
  // WebView documents: one hop per request (the frame follows redirects itself, so the lab decides each one), with the relay's resolver, --ca roots and client identities
  const webview = createWebViewRelay({ allowed, timeoutMs, note, port: () => server.address()?.port ?? port,
    upstream: (target, method, headers, body, { signal, timeoutMs: ms }) => send(target, method, headers, body, ms ?? timeoutMs, 0, identities, ca, { ...transport, signal, manualRedirects: true }) });
  // the adb device (src/adb.cjs): only with --platform android or both; without it /adb is refused, and the lab knows from /hello that this relay has no device to offer
  const adb = platforms.includes('android') ? createAdbBridge({ allowed, note, ...adbOptions }) : null;
  // the iOS simulator bridge (src/simctl.cjs): only with --platform ios or both; exposes the iOS Browser Lab page to `xcrun simctl`
  const simctl = platforms.includes('ios') ? createSimctlBridge({ allowed, note, ...simctlOptions }) : null;
  server.on('upgrade', (req, socket) => {
    const route = relayRoute(new URL(req.url, 'http://relay.invalid').pathname);
    if (route === 'webview') return webview.channel(req, socket);
    if (route === 'adb') { if (adb) return adb.channel(req, socket); return socket.end('HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nthe adb device is off: start the relay with --platform android'); }
    if (route === 'simctl') { if (simctl) return simctl.channel(req, socket); return socket.end('HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nthe iOS simulator bridge is off: start the relay with --platform ios'); }
    if (route === 'mux') return muxChannel({ req, socket, allowed, answer: exchange => relayAnswer({ ...exchange, identities, ca, timeoutMs, transport }), sessions,
      onExchange: (exchange, outcome) => { let shown = ''; try { const parsed = new URL(exchange.params.get('url') ?? ''); shown = `${parsed.protocol}//${parsed.host}${parsed.pathname}`; } catch { shown = '(invalid url)'; } note({ method: exchange.method, url: shown, status: exchange.status ?? 502, ...(outcome && outcome !== 'aborted' ? { error: outcome } : {}), ...(outcome === 'aborted' ? { error: 'aborted' } : {}), ms: Date.now() - exchange.started, via: 'channel' }); } });
    return tunnel({ req, socket, route, allowed, timeoutMs, identities, ca, note });
  });
  const close = server.close.bind(server);   // an upgraded socket keeps the server open, so close() ends the channels and the kept-alive upstream connections first
  server.close = callback => { webview.close(); adb?.close(); simctl?.close(); for (const socket of sessions) socket.destroy(); for (const agent of Object.values(agents)) agent.destroy(); return close(callback); };
  server.recent = recent;
  server.clientIdentityCount = () => identities.size;
  server.channelCount = () => sessions.size;
  server.webviewChannelCount = () => webview.channelCount();
  server.adbStatus = () => adb ? adb.status() : null;
  server.simctlStatus = () => simctl ? simctl.status() : null;
  server.closeChannels = () => { for (const socket of sessions) socket.destroy(); };   // drops every open channel at once (as a relay that stops does)
  return server;
}

/** A resolver given as a callback (dns.lookup's shape) or as a function returning a promise of { address, family } (or a list), in the callback form Node's sockets call. */
function nodeLookup(lookup) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    let settled = false;
    const done = (error, result) => { if (settled) return; settled = true; if (error) return callback(error); const list = Array.isArray(result) ? result : [result]; if (options?.all) callback(null, list); else callback(null, list[0].address, list[0].family); };
    try { const out = lookup(hostname, options, (error, address, family) => done(error, Array.isArray(address) ? address : { address, family })); if (out && typeof out.then === 'function') out.then(result => done(null, result), error => done(error)); }
    catch (error) { done(error); }
  };
}
/** One keep-alive agent per scheme: Node pools its connections per destination (host:port), so the exchanges to one server reuse their TCP (and TLS) connections. */
function keepAliveAgents() { return { 'http:': new http.Agent({ keepAlive: true }), 'https:': new https.Agent({ keepAlive: true }) }; }

/**
 * The headers the target gets, from the headers the lab sent ([name, value] entries, a value may be an array): the app's own, the ones a browser may not send restored from
 * `x-apkweb-<name>`, none of the browser's (Origin, Referer, Sec-*, its Cookie and User-Agent) and no hop-by-hop header. The same rule for the per-request path and the channel.
 */
function upstreamHeaders(entries) {
  const headers = new Headers();
  for (const [name, value] of entries) {
    const lower = String(name).toLowerCase(), values = Array.isArray(value) ? value : [value];
    if (lower.startsWith('x-apkweb-')) { const original = lower.slice('x-apkweb-'.length); if (original !== 'accept-encoding' && !HOP_BY_HOP.has(original)) for (const v of values) headers.append(original, v); continue; }
    if (HOP_BY_HOP.has(lower) || FROM_BROWSER.has(lower) || lower.startsWith('sec-') || lower.startsWith('access-control-')) continue;
    for (const v of values) headers.append(name, v);
  }
  return headers;
}
/** The target's response headers as the page gets them through the per-request path: hop-by-hop and the target's CORS headers left out, Set-Cookie as x-apkweb-set-cookie (JSON). */
function pageHeaders(response) {
  const out = [];
  for (const [name, value] of Object.entries(response.headers)) { const lower = name.toLowerCase(); if (RESPONSE_DROP.has(lower) || lower.startsWith('access-control-')) continue; for (const v of Array.isArray(value) ? value : [value]) out.push([name, String(v)]); }
  const cookies = response.headers['set-cookie'] ?? [];
  if (cookies.length) out.push(['x-apkweb-set-cookie', JSON.stringify(cookies)]);
  return out;
}

/**
 * One exchange of the channel, decided exactly as the per-request path decides it: `params` is the relay's query (url, client-identity-key), `headers` the lab's headers.
 * -> { local: { status, message } } (the relay's own answer: a bad url, a body over 32 MiB), { error: { code, message } } (the target could not be reached: the per-request path's
 * 502 with x-apkweb-relay-error-code), or { response } (the target's http.IncomingMessage, redirects already followed).
 */
async function relayAnswer({ method, params, headers: entries, body, length = 0, identities, ca, timeoutMs, transport = {}, signal }) {
  const target = params.get('url');
  let parsed; try { parsed = new URL(target ?? ''); } catch { return { local: { status: 400, message: 'missing or invalid url parameter' } }; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { local: { status: 400, message: `unsupported scheme ${parsed.protocol}` } };
  if (params.get('client-identity')) return { local: { status: 400, message: 'a client identity is handed over the per-request path, not the channel' } };
  const missing = missingIdentity(identities, params, parsed.protocol === 'https:' ? destination(parsed.hostname, parsed.port || '443') : null);
  if (missing) return { error: { code: NO_IDENTITY_CODE, message: missing } };
  if (length > MAX_BODY) return { local: { status: 413, message: 'request body over 32 MiB' } };
  try { return { response: await send(parsed, method, upstreamHeaders(entries), method !== 'GET' && method !== 'HEAD' && body?.length ? body : undefined, timeoutMs, 0, identities, ca, { ...transport, signal, identityKey: params.get('client-identity-key') }) }; }
  catch (error) { return { error: { code: error?.code ?? 'EFETCH', message: String(error?.message ?? error).replace(/[\r\n]+/g, ' ').slice(0, 300) } }; }
}

// ---- The parallel channel (/mux) --------------------------------------------------------------------------------------------------------------------------------------------
// One WebSocket from the lab carries many exchanges at once, multiplexed by id; each runs here concurrently, through Node's HTTP client (keep-alive agents), decided by relayAnswer.
// Text messages are JSON control messages, binary messages body bytes: [kind u8][id u32 big-endian][bytes] (kind 1: request body, lab -> relay; kind 2: response body, relay -> lab).
//   relay -> lab  {"t":"hello","v":1,"window":262144,"maxBody":33554432,"frame":65536}       the first message: this relay has the channel (an older relay refuses the upgrade)
//   lab -> relay  {"t":"req","id":n,"method","query":"?url=...","headers":[[name,value]...],"length":bytes}   then `length` request body bytes in kind-1 frames (none above maxBody)
//   relay -> lab  {"t":"head","id":n,"status","statusText","headers":[[name,value]...]}       the headers the per-request path gives the page (x-apkweb-set-cookie included)
//   relay -> lab  kind-2 frames, never more than the credit the lab granted: `window` bytes at first, plus every {"t":"credit","id":n,"n":bytes} the lab sends as its reader consumes
//   relay -> lab  {"t":"end","id":n}  |  {"t":"error","id":n,"code","message"}   (before the head: the per-request path's 502 relay error; after it: the body failed)
//   lab -> relay  {"t":"abort","id":n}   the app closed the exchange: the upstream request is destroyed
// A Content-Encoding the browser would have decoded on the per-request path (gzip, deflate, br, zstd) is decoded here, nothing else: the lab gets the bytes the page would have got.
// Nothing is compressed, cached or kept. Backpressure: a full socket (write() false) holds every exchange's body until 'drain'; an exchange out of credit pauses its upstream.
const MUX_VERSION = 1;
const MUX_WINDOW = 256 * 1024, MUX_FRAME = 64 * 1024, KIND_REQUEST_BODY = 1, KIND_RESPONSE_BODY = 2;
const NULL_BODY = new Set([101, 103, 204, 205, 304]);   // statuses fetch gives no body for
/** A binary WebSocket frame (unmasked, server -> client) holding [kind][id][bytes], written in one buffer. */
function muxFrame(kind, id, bytes) {
  const n = 5 + bytes.length, head = n < 126 ? 2 : n < 65536 ? 4 : 10, out = Buffer.allocUnsafe(head + n);
  out[0] = 0x82; if (n < 126) out[1] = n; else if (n < 65536) { out[1] = 126; out.writeUInt16BE(n, 2); } else { out[1] = 127; out.writeUInt32BE(Math.floor(n / 0x100000000), 2); out.writeUInt32BE(n >>> 0, 6); }
  out[head] = kind; out.writeUInt32BE(id >>> 0, head + 1); bytes.copy(out, head + 5); return out;
}
/** The body as the page would have read it: a Content-Encoding the browser decodes (gzip, x-gzip, deflate zlib or raw, br, zstd) undone; any other (or several) left as it came. */
async function decodedBody(response) {
  const coding = String(response.headers['content-encoding'] ?? '').trim().toLowerCase();
  if (coding === 'gzip' || coding === 'x-gzip') return response.pipe(zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH }));
  if (coding === 'br') return response.pipe(zlib.createBrotliDecompress());
  if (coding === 'zstd' && typeof zlib.createZstdDecompress === 'function') return response.pipe(zlib.createZstdDecompress());
  if (coding !== 'deflate') return response;
  // "deflate" is zlib-wrapped by the standard, raw by some servers; a browser takes both. The first bytes say which.
  const first = await new Promise(resolve => { const done = value => { response.off('data', onData); response.off('end', onEnd); response.off('error', onEnd); response.pause(); resolve(value); }, onData = chunk => done(chunk), onEnd = () => done(null); response.on('data', onData); response.once('end', onEnd); response.once('error', onEnd); });
  if (!first) return Readable.from([]);
  const wrapped = first.length >= 2 && (first[0] & 0x0f) === 8 && ((first[0] << 8) | first[1]) % 31 === 0;
  const decoder = wrapped ? zlib.createInflate({ finishFlush: zlib.constants.Z_SYNC_FLUSH }) : zlib.createInflateRaw({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
  decoder.write(first);
  if (response.readableEnded) decoder.end(); else response.pipe(decoder);   // a body of one chunk has ended already
  return decoder;
}
/** The channel's upgrade: the same origin rule as the per-request path. `answer(exchange)` decides an exchange (relayAnswer). */
function muxChannel({ req, socket, allowed, answer, sessions, onExchange = () => {} }) {
  const origin = req.headers.origin ?? '';
  const refuse = (status, text, message) => { socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${message}`); };
  if (!allowed.has(origin)) return refuse(403, 'Forbidden', `origin not allowed: ${origin || '(none)'}`);
  const key = req.headers['sec-websocket-key']; if (!key || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') return refuse(400, 'Bad Request', 'a WebSocket upgrade is expected');
  socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${createHash('sha1').update(key + WS_GUID).digest('base64')}`, '', ''].join('\r\n'));
  socket.setNoDelay?.(true); sessions?.add(socket);
  const exchanges = new Map(); let blocked = false, closed = false;
  const write = frame => { if (closed || socket.destroyed) return false; if (!socket.write(frame)) blocked = true; return true; };
  const say = value => write(wsFrame(0x1, Buffer.from(JSON.stringify(value))));
  const protocolError = text => { say({ t: 'error', id: 0, code: 'EPROTO', message: text }); closed = true; socket.end(wsFrame(0x8, Buffer.from([1002 >> 8, 1002 & 255]))); };
  const forget = exchange => { exchanges.delete(exchange.id); exchange.done = true; };
  const finish = exchange => { if (exchange.done) return; forget(exchange); say({ t: 'end', id: exchange.id }); onExchange(exchange, null); };
  const failed = (exchange, code, message) => { if (exchange.done) return; forget(exchange); say({ t: 'error', id: exchange.id, code, message: String(message).replace(/[\r\n]+/g, ' ').slice(0, 300) }); onExchange(exchange, code); };
  // sends what the exchange's credit and the socket allow; the upstream is paused while bytes wait, resumed once they left
  const pump = exchange => {
    while (exchange.pending.length && exchange.credit > 0 && !blocked && !exchange.done) {
      const chunk = exchange.pending[0], n = Math.min(chunk.length, exchange.credit, MUX_FRAME);
      write(muxFrame(KIND_RESPONSE_BODY, exchange.id, n === chunk.length ? chunk : chunk.subarray(0, n)));
      exchange.credit -= n; exchange.waiting -= n; if (n === chunk.length) exchange.pending.shift(); else exchange.pending[0] = chunk.subarray(n);
    }
    if (exchange.source && !exchange.done) { if (exchange.waiting > 0) exchange.source.pause(); else exchange.source.resume(); }
    if (exchange.ended && !exchange.pending.length) finish(exchange);
  };
  const start = async exchange => {
    const controller = new AbortController(); exchange.controller = controller;
    const body = exchange.chunks.length ? Buffer.concat(exchange.chunks) : null; exchange.chunks = [];
    const result = await answer({ method: exchange.method, params: exchange.params, headers: exchange.headers, body, length: exchange.length, signal: controller.signal });
    if (exchange.done || closed) { result.response?.destroy(); return; }   // aborted (or the channel closed) while the target was being asked
    if (result.error) return failed(exchange, result.error.code, result.error.message);
    if (result.local) {
      const text = Buffer.from(result.local.message);
      say({ t: 'head', id: exchange.id, status: result.local.status, statusText: http.STATUS_CODES[result.local.status] ?? '', headers: [['content-type', 'text/plain; charset=utf-8'], ['content-length', String(text.length)]] });
      exchange.pending.push(text); exchange.waiting += text.length; exchange.ended = true; return pump(exchange);
    }
    const response = result.response; exchange.status = response.statusCode;
    say({ t: 'head', id: exchange.id, status: response.statusCode, statusText: response.statusMessage || http.STATUS_CODES[response.statusCode] || '', headers: pageHeaders(response) });
    if (exchange.method === 'HEAD' || NULL_BODY.has(response.statusCode)) { response.resume(); return finish(exchange); }
    let source; try { source = await decodedBody(response); } catch (error) { response.destroy(); return failed(exchange, error?.code ?? 'EFETCH', error?.message ?? error); }
    if (exchange.done || closed) { response.destroy(); return; }
    exchange.source = source; exchange.response = response;
    source.on('data', chunk => { exchange.pending.push(chunk); exchange.waiting += chunk.length; pump(exchange); });
    source.on('end', () => { exchange.ended = true; pump(exchange); });
    const broken = error => { if (!exchange.done) { response.destroy(); failed(exchange, error?.code ?? 'ECONNRESET', error?.message ?? 'the target closed the connection'); } };
    source.on('error', broken); if (source !== response) response.on('error', broken);
    response.on('close', () => { if (!response.complete) broken(Object.assign(new Error('the target closed the connection before the end of the body'), { code: 'ECONNRESET' })); });
  };
  const onText = text => {
    let message; try { message = JSON.parse(text); } catch { return protocolError('a control message that is not JSON'); }
    const id = message?.id;
    if (message?.t === 'req') {
      if (!Number.isInteger(id) || id < 1 || id > 0xffffffff || exchanges.has(id)) return protocolError(`req: bad or duplicate id ${id}`);
      const length = Number(message.length) || 0, method = String(message.method ?? 'GET').toUpperCase();
      const exchange = { id, method, params: new URLSearchParams(String(message.query ?? '')), headers: Array.isArray(message.headers) ? message.headers.filter(pair => Array.isArray(pair) && pair.length === 2).map(([n, v]) => [String(n), String(v)]) : [],
        length, chunks: [], received: 0, credit: MUX_WINDOW, pending: [], waiting: 0, ended: false, done: false, source: null, response: null, controller: null, status: null, started: Date.now() };
      exchanges.set(id, exchange);
      if (length <= 0 || length > MAX_BODY) start(exchange);   // over the limit: the lab sends no body, the answer is the per-request path's 413
      return;
    }
    const exchange = exchanges.get(id); if (!exchange) return;   // an exchange that already ended (an abort or a credit crossing its end)
    if (message.t === 'credit') { exchange.credit += Math.max(0, Number(message.n) || 0); pump(exchange); }
    else if (message.t === 'abort') { forget(exchange); exchange.controller?.abort(); exchange.response?.destroy(); exchange.source?.destroy?.(); onExchange(exchange, 'aborted'); }
  };
  const onBinary = payload => {
    if (payload.length < 5 || payload[0] !== KIND_REQUEST_BODY) return protocolError('a binary message that is not a request body');
    const exchange = exchanges.get(payload.readUInt32BE(1)); if (!exchange || exchange.controller) return;   // aborted, or more bytes than announced (ignored once started)
    const bytes = payload.subarray(5); exchange.chunks.push(bytes); exchange.received += bytes.length;
    if (exchange.received >= exchange.length) start(exchange);
  };
  const decode = wsDecoder();
  socket.on('data', chunk => {
    for (const { opcode, payload } of decode(chunk)) {
      if (closed) return;
      if (opcode === 0x1) onText(payload.toString('utf8'));
      else if (opcode === 0x2) onBinary(payload);
      else if (opcode === 0x9) write(wsFrame(0xA, payload));
      else if (opcode === 0x8) { closed = true; if (!socket.destroyed) socket.end(wsFrame(0x8, Buffer.from([1000 >> 8, 1000 & 255]))); }
    }
  });
  socket.on('drain', () => { blocked = false; for (const exchange of [...exchanges.values()]) { pump(exchange); if (blocked) break; } });
  socket.on('error', () => {});
  socket.on('close', () => { closed = true; sessions?.delete(socket); for (const exchange of exchanges.values()) { exchange.done = true; exchange.controller?.abort(); exchange.response?.destroy(); } exchanges.clear(); });
  say({ t: 'hello', v: MUX_VERSION, window: MUX_WINDOW, maxBody: MAX_BODY, frame: MUX_FRAME });
}

// ---- TCP tunnel (/tcp): a TCP stream for a socket of the lab whose conversation is not HTTP/1.1 (HTTP/2 with prior knowledge, as gRPC clients speak; MQTT; a database
// protocol). The page opens a WebSocket here (ws://127.0.0.1:<port>/tcp?host=&port=&tls=0|1&alpn=), the relay connects to the target from this machine and copies the bytes
// both ways. First message (text JSON): {"connected":true,"alpn":...} or {"error":{"code","message"}}; then binary messages are the TCP bytes. tls=1: the relay does the TLS (the lab
// hands the app's plaintext, as its fetch path does) with the ALPN list asked for, and reports the protocol the server chose. Same origin rule as above.
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function wsFrame(opcode, payload) {
  const n = payload.length, head = n < 126 ? 2 : n < 65536 ? 4 : 10, out = Buffer.alloc(head + n);
  out[0] = 0x80 | opcode; if (n < 126) out[1] = n; else if (n < 65536) { out[1] = 126; out.writeUInt16BE(n, 2); } else { out[1] = 127; out.writeUInt32BE(Math.floor(n / 0x100000000), 2); out.writeUInt32BE(n >>> 0, 6); }
  payload.copy?.(out, head) ?? out.set(payload, head); return out;
}
/** The client frames (masked) of a WebSocket byte stream: push(chunk) -> [{ opcode, payload }] (fragments joined). */
function wsDecoder() {
  let buffer = Buffer.alloc(0), parts = null, partsOpcode = 0;
  return chunk => {
    buffer = Buffer.concat([buffer, chunk]); const out = [];
    for (;;) {
      if (buffer.length < 2) break;
      const fin = (buffer[0] & 0x80) !== 0, opcode = buffer[0] & 0x0f, masked = (buffer[1] & 0x80) !== 0; let length = buffer[1] & 0x7f, at = 2;
      if (length === 126) { if (buffer.length < 4) break; length = buffer.readUInt16BE(2); at = 4; } else if (length === 127) { if (buffer.length < 10) break; length = buffer.readUInt32BE(2) * 0x100000000 + buffer.readUInt32BE(6); at = 10; }
      const mask = at; if (masked) at += 4; if (buffer.length < at + length) break;
      const payload = Buffer.from(buffer.subarray(at, at + length)); if (masked) for (let i = 0; i < length; i++) payload[i] ^= buffer[mask + (i & 3)];
      buffer = buffer.subarray(at + length);
      if (opcode >= 0x8) { out.push({ opcode, payload }); continue; }
      if (opcode === 0) parts?.push(payload); else { parts = [payload]; partsOpcode = opcode; }
      if (fin && parts) { out.push({ opcode: partsOpcode, payload: Buffer.concat(parts) }); parts = null; }
    }
    return out;
  };
}
/** 'host:port' as the identities are keyed (the host lowercased, IPv6 brackets dropped). */
const destination = (host, port) => `${String(host).toLowerCase().replace(/^\[|\]$/g, '')}:${port}`;
const pem = (label, bytes) => `-----BEGIN ${label}-----\n${bytes.toString('base64').replace(/.{1,64}/g, line => line + '\n')}-----END ${label}-----\n`;
/** The id of an identity, as the lab computes it (src/client-identity.js identityKey): the length and FNV-1a of the leaf certificate's DER. */
const identityId = leafDer => { let h = 0x811c9dc5; for (const b of leafDer) h = Math.imul(h ^ b, 0x01000193) >>> 0; return `${leafDer.length}:${h.toString(16)}`; };
/**
 * A client identity is presented only to a request that names it (client-identity-key: the id of the leaf certificate the app's KeyManager chose for this connection) and only
 * while the relay holds exactly that one for the destination. A request that names none gets none: an identity handed over earlier (another run of the app, a certificate the
 * app has since renewed, an expired one) never reaches a server by itself. Before 0.7.0 the relay presented whatever it last held for the destination, so a certificate that
 * had expired kept going out until the relay was restarted.
 */
function chosenIdentity(identities, where, wanted) {
  if (!wanted || !where) return null;
  const held = identities?.get(where); return held && held.id === wanted ? held : null;
}
/** A request that names an identity the relay does not hold for its destination (none: the relay was restarted or forgot it; another: the app chose a new certificate): the reason it must not go out, else null. The lab hands the identity (again) and repeats the request. */
function missingIdentity(identities, params, where) {
  const wanted = params.get('client-identity-key'); if (!wanted || !where) return null;
  const held = identities.get(where);
  if (!held) return `the relay holds no client certificate for ${where} (it was restarted, or forgot it): the lab hands it again`;
  return held.id === wanted ? null : `the relay holds another client certificate for ${where} than the one this connection chose: the lab hands the new one`;
}
/** {key: base64 PKCS#8, chain: [base64 DER]} -> { key, cert } in PEM, checked by node:crypto; null for an empty chain (forget). */
function parseIdentity(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.chain)) throw new Error('expected {"key", "chain": [...]}');
  if (body.chain.length === 0) return null;
  const keyDer = Buffer.from(String(body.key ?? ''), 'base64'), certs = body.chain.map(item => Buffer.from(String(item), 'base64'));
  const key = createPrivateKey({ key: keyDer, format: 'der', type: 'pkcs8' });   // throws for anything that is not a PKCS#8 private key
  const leaf = new X509Certificate(certs[0]); if (!leaf.checkPrivateKey(key)) throw new Error('the private key does not match the first certificate of the chain');
  return { key: pem('PRIVATE KEY', keyDer), cert: certs.map(der => pem('CERTIFICATE', der)).join(''), id: identityId(certs[0]) };
}
async function tunnel({ req, socket, route, allowed, timeoutMs, identities, ca = null, note = () => {} }) {
  const url = new URL(req.url, 'http://relay.invalid'), origin = req.headers.origin ?? '';
  const refuse = (status, text, message) => { socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${message}`); };
  if (route !== 'tcp') return refuse(404, 'Not Found', 'unknown path');
  if (!allowed.has(origin)) return refuse(403, 'Forbidden', `origin not allowed: ${origin || '(none)'}`);
  const key = req.headers['sec-websocket-key']; if (!key || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') return refuse(400, 'Bad Request', 'a WebSocket upgrade is expected');
  const host = url.searchParams.get('host') ?? '', port = Number(url.searchParams.get('port')), secure = url.searchParams.get('tls') === '1', alpn = (url.searchParams.get('alpn') ?? '').split(',').map(p => p.trim()).filter(Boolean);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return refuse(400, 'Bad Request', 'host and port are required');
  const missing = missingIdentity(identities ?? new Map(), url.searchParams, secure ? destination(host, port) : null);
  socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${createHash('sha1').update(key + WS_GUID).digest('base64')}`, '', ''].join('\r\n'));
  socket.setNoDelay?.(true);
  const say = value => { if (!socket.destroyed) socket.write(wsFrame(0x1, Buffer.from(JSON.stringify(value)))); };
  const closeFrame = code => wsFrame(0x8, Buffer.from([code >> 8, code & 255]));
  const fail = (code, message) => { say({ error: { code, message: String(message).replace(/[\r\n]+/g, ' ').slice(0, 300) } }); socket.end(closeFrame(1011)); };
  socket.on('error', () => {});
  if (missing) return fail(NO_IDENTITY_CODE, missing);
  let connected = false; const started = Date.now();
  const roots = secure ? trusted(ca) : null;
  const identity = secure ? chosenIdentity(identities, destination(host, port), url.searchParams.get('client-identity-key')) : null;   // only the identity this tunnel named
  const upstream = secure ? tls.connect({ host, port, servername: isIP(host) ? undefined : host, ALPNProtocols: alpn.length ? alpn : undefined, ...(identity ? { key: identity.key, cert: identity.cert } : {}), ...(roots ? { ca: roots } : {}) }) : net.connect({ host, port });
  const timer = setTimeout(() => { if (!connected) { upstream.destroy(); fail('ETIMEDOUT', `connect to ${host}:${port} timed out after ${timeoutMs} ms`); } }, timeoutMs);
  upstream.once(secure ? 'secureConnect' : 'connect', () => { connected = true; clearTimeout(timer); upstream.setNoDelay?.(true); say({ connected: true, alpn: secure ? upstream.alpnProtocol || null : null }); note({ method: 'TCP', url: `${secure ? 'tls' : 'tcp'}://${host}:${port}`, status: 101, ms: Date.now() - started }); });
  upstream.on('data', chunk => { if (!socket.destroyed) socket.write(wsFrame(0x2, chunk)); });
  upstream.on('error', error => { clearTimeout(timer); if (!connected) { note({ method: 'TCP', url: `${secure ? 'tls' : 'tcp'}://${host}:${port}`, status: 502, error: error.code ?? 'ECONNREFUSED', ms: Date.now() - started }); fail(error.code ?? 'ECONNREFUSED', error.message); } else socket.destroy(); });
  upstream.on('close', () => { clearTimeout(timer); if (connected && !socket.destroyed) socket.end(closeFrame(1000)); });
  const decode = wsDecoder();
  socket.on('data', chunk => {
    for (const { opcode, payload } of decode(chunk)) {
      if (opcode === 0x2 || opcode === 0x1) { if (!upstream.destroyed) upstream.write(payload); }
      else if (opcode === 0x9) socket.write(wsFrame(0xA, payload));
      else if (opcode === 0x8) { upstream.end(); if (!socket.destroyed) socket.end(closeFrame(1000)); }
    }
  });
  socket.on('close', () => { clearTimeout(timer); upstream.destroy(); });
}

/** The roots for an upstream TLS connection: the system's plus the --ca certificates of this moment, or null (the system's, Node's default) without any. */
function trusted(ca) { const extra = typeof ca === 'function' ? ca() : ca; return extra?.length ? [...tls.rootCertificates, ...extra] : null; }

/**
 * --ca files as a function the relay asks at every upstream TLS connection: each file is read again when its modification time or size changed (a renewed internal CA takes effect
 * without restarting the relay); a file that cannot be read keeps its last good content and is reported once. `warn` gets one line per problem (an expired certificate included).
 */
function caFromFiles(files, { warn = message => console.warn(message), now = () => Date.now() } = {}) {
  const state = new Map();   // path -> { stamp, pem, reported }
  const load = file => {
    const known = state.get(file); let stamp;
    try { const stat = statSync(file); stamp = `${stat.mtimeMs}:${stat.size}`; }
    catch (error) { if (!known?.reported) warn(`--ca ${file}: ${error.message}${known?.pem ? ' (still using the copy read before)' : ''}`); if (known) known.reported = true; else state.set(file, { stamp: null, pem: null, reported: true }); return known?.pem ?? null; }
    if (known && known.stamp === stamp) return known.pem;
    let text; try { text = readFileSync(file, 'utf8'); } catch (error) { warn(`--ca ${file}: ${error.message}`); return known?.pem ?? null; }
    for (const block of text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []) {
      try { const cert = new X509Certificate(block); if (Date.parse(cert.validTo) <= now()) warn(`--ca ${file}: the certificate "${cert.subject.replace(/\n/g, ', ')}" expired on ${cert.validTo}; renew the file (it is read again when it changes)`); } catch { /* not a certificate Node can parse: the TLS handshake says so */ }
    }
    state.set(file, { stamp, pem: text, reported: false }); return text;
  };
  return () => files.map(load).filter(Boolean);
}

/** One upstream exchange over node:http(s), following redirects the way fetch does (at most 20; 303, and 301/302 after a POST, continue as GET without a body). */
function send(url, method, headers, body, timeoutMs, hops = 0, identities = null, ca = null, transport = {}) {
  // the identity of this hop: the one the request named, for its destination (chosenIdentity); a redirect to another destination of the same exchange presents the identity the app
  // chose for that destination in this session, if any (the lab names one key per request)
  const where = url.protocol === 'https:' ? destination(url.hostname, url.port || '443') : null;
  const identity = where === null ? null : hops === 0 || where === transport.identityFor ? chosenIdentity(identities, where, transport.identityKey) : identities?.get(where) ?? null;
  return new Promise((resolve, reject) => {
    const outgoing = {}; headers.forEach((value, name) => { outgoing[name] = name.toLowerCase() === 'cookie' ? value : (outgoing[name] ? `${outgoing[name]}, ${value}` : value); });
    if (body) outgoing['content-length'] = String(body.length);
    const roots = url.protocol === 'https:' ? trusted(ca) : null;   // asked now: a renewed --ca file applies to the next connection
    // the relay's keep-alive agents, for every connection: an https.Agent pools by the TLS material of the request too (its key, cert and ca are part of the pool's name), so a
    // connection that presented a client identity is reused only by requests that name that identity, as a phone's HTTP client keeps its mTLS connection open. A new connection
    // per request (what the relay did before 0.7.2) cost every such request a full TLS handshake with the server.
    const agent = transport.agents?.[url.protocol];
    const request = (url.protocol === 'https:' ? https : http).request(url, { method, headers: outgoing, timeout: timeoutMs, ...(agent ? { agent } : {}), ...(transport.signal ? { signal: transport.signal } : {}), ...(transport.lookup ? { lookup: transport.lookup } : {}), ...(identity ? { key: identity.key, cert: identity.cert } : {}), ...(roots ? { ca: roots } : {}) }, response => {
      const status = response.statusCode, location = response.headers.location;
      if (!transport.manualRedirects && [301, 302, 303, 307, 308].includes(status) && location) {
        response.resume();
        if (hops >= 20) return reject(Object.assign(new Error('Too many follow-up requests: 21'), { code: 'EREDIRECT' }));
        const next = new URL(location, url), asGet = status === 303 || ((status === 301 || status === 302) && method === 'POST');
        const nextHeaders = new Headers(headers); if (asGet) { nextHeaders.delete('content-type'); nextHeaders.delete('content-length'); }
        if (next.host !== url.host) { nextHeaders.delete('authorization'); nextHeaders.delete('cookie'); }   // credentials never follow a redirect to another host, as with fetch
        return resolve(send(next, asGet ? 'GET' : method, nextHeaders, asGet ? undefined : body, timeoutMs, hops + 1, identities, ca, hops === 0 ? { ...transport, identityFor: where } : transport));
      }
      resolve(response);
    });
    request.on('timeout', () => request.destroy(Object.assign(new Error(`connect to ${url.host} timed out after ${timeoutMs} ms`), { code: 'ETIMEDOUT' })));
    request.on('error', reject);
    request.end(body);
  });
}


const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** The address for the lab's Proxy field of a relay on `port`; on the default port the field stays empty (the lab finds the relay by itself). */
const proxyAddress = port => `http://127.0.0.1:${port}/?url={url}`;
function statusPage({ port, adb = false, simctl = false }) {
  const automatic = port === DEFAULT_PORT;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>APK Lab Relay</title><link rel="icon" type="image/png" href="${STATUS_ICON}">
<style>
:root{--bg:#f6f7fb;--card:#fff;--ink:#1d2130;--muted:#667085;--line:#e3e6ee;--accent:#4f46e5;--ok:#1a7f4b;--bad:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#0f1117;--card:#171a23;--ink:#e6e8ef;--muted:#98a0b3;--line:#272b38;--accent:#8b84ff;--ok:#4cc38a;--bad:#ff7b72}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 16px 48px}h1{font-size:20px;margin:0 0 4px}p{margin:0 0 12px;color:var(--muted)}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin-top:16px}h2{font-size:14px;margin:0 0 10px}
.url{display:flex;gap:8px}.url input{flex:1;min-width:0;font:13px ui-monospace,SFMono-Regular,Menlo,monospace;padding:9px 10px;border:1px solid var(--line);border-radius:7px;background:var(--bg);color:var(--ink)}
button{font:600 13px system-ui,sans-serif;padding:9px 14px;border-radius:7px;border:0;background:var(--accent);color:#fff;cursor:pointer}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
ul{margin:0;padding-left:18px}table{width:100%;border-collapse:collapse;font-size:12px}td,th{text-align:left;padding:5px 6px;border-bottom:1px solid var(--line);white-space:nowrap}
td.url-cell{white-space:normal;word-break:break-all}.ok{color:var(--ok)}.bad{color:var(--bad)}.empty{color:var(--muted)}
</style></head><body><main>
<h1>APK Lab Relay ${VERSION}</h1>
<p>Running on 127.0.0.1:${port}. While this program is open, APK Browser Lab reaches any server without CORS errors.</p>
<section><h2>${automatic ? 'Nothing to copy' : 'Address for the Proxy field'}</h2><p>${automatic ? 'The lab finds this relay by itself: leave Controls › Network › Proxy and relay empty. It is looked for when the page loads and before an app opens. The address below is for a page that embeds the lab.' : `The lab looks for a relay on port ${DEFAULT_PORT} only. On this port, paste the address below in Controls › Network › Proxy and relay.`}</p>
<div class="url"><input id="proxy" readonly value="${escapeHtml(proxyAddress(port))}" aria-label="Proxy address"><button id="copy" type="button">Copy</button></div>
<p style="margin:10px 0 0">The relay reaches any destination: the internet, this computer and the local network.</p></section>
${adb ? '<section><h2>Android device (adb)</h2><p id="adb" style="margin:0">Waiting for the lab page: open the lab and the device APK-LAB appears in adb and Android Studio.</p></section>' : ''}
${simctl ? '<section><h2>iOS simulator (xcrun simctl)</h2><p id="simctl" style="margin:0">Waiting for the iOS Browser Lab page: open the lab and the simulator IOS-LAB appears in xcrun simctl.</p></section>' : ''}
<section><h2>Recent requests</h2><p id="channels" style="margin:0 0 10px">Parallel channel: none open (the lab's Network › Parallel relay channel switch opens one).</p><table><thead><tr><th>Time</th><th>Method</th><th>Status</th><th>ms</th><th>Via</th><th>Destination</th></tr></thead><tbody id="log"><tr><td colspan="6" class="empty">None yet.</td></tr></tbody></table></section>
</main><script>
document.getElementById('copy').addEventListener('click', async () => { const input = document.getElementById('proxy'); try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); } document.getElementById('copy').textContent = 'Copied'; setTimeout(() => { document.getElementById('copy').textContent = 'Copy'; }, 1500); });
const cell = (text, cls) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; return td; };
async function refresh() {
  try {
    const data = await (await fetch('/status.json', { cache: 'no-store' })).json(), body = document.getElementById('log');
    document.getElementById('channels').textContent = data.channels ? 'Parallel channel: ' + data.channels + ' open (one WebSocket per lab page carries all its requests at once).' : 'Parallel channel: none open (the lab\'s Network › Parallel relay channel switch opens one).';
    const adb = document.getElementById('adb');
    if (adb && data.adb) adb.textContent = data.adb.lab && data.adb.serial ? 'APK-LAB is connected: adb lists ' + data.adb.serial + ' (127.0.0.1:' + data.adb.adbPort + '), ' + data.adb.hosts + ' adb connection(s).' : data.adb.serial ? 'The lab page left; the device ' + data.adb.serial + ' goes away in a few seconds unless it comes back.' : 'Waiting for the lab page: open the lab and the device APK-LAB appears in adb and Android Studio.';
    const simctl = document.getElementById('simctl');
    if (simctl && data.simctl) simctl.textContent = data.simctl.lab ? data.simctl.name + ' is connected: xcrun simctl lists ' + data.simctl.udid + ' (' + data.simctl.runtime + ', Booted).' : 'Waiting for the iOS Browser Lab page: open the lab and the simulator ' + data.simctl.name + ' appears in xcrun simctl.';
    if (!data.recent.length) return;
    body.replaceChildren(...data.recent.slice().reverse().map(item => { const tr = document.createElement('tr'); tr.append(cell(new Date(item.at).toLocaleTimeString()), cell(item.method), cell(item.error || String(item.status), item.error || item.status >= 400 ? 'bad' : 'ok'), cell(String(item.ms)), cell(item.via === 'channel' ? 'channel' : item.method === 'TCP' ? 'tunnel' : item.method === 'ADB' ? 'adb' : item.method === 'SIMCTL' ? 'simctl' : 'request'), cell(item.url, 'url-cell')); return tr; }));
  } catch {}
}
refresh(); setInterval(refresh, 2000);
</script></body></html>`;
}

// ---- the desktop app: settings kept between runs, the command line, the browser opened on the status page ----------------------------------------------------------------
function configDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const chosen = env.APK_LAB_RELAY_CONFIG_DIR || env.APKWEB_RELAY_CONFIG_DIR; if (chosen) return chosen;   // another folder (tests, a second relay); APKWEB_RELAY_CONFIG_DIR: the name the lab's own relay used
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'apk-lab-relay');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'apk-lab-relay');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'apk-lab-relay');
}
function loadSettings(dir) {
  let saved = {}; try { saved = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')); } catch { saved = {}; }
  return saved && typeof saved === 'object' ? saved : {};
}
function saveSettings(dir, settings) {
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 }); return true; } catch { return false; }
}
const HELP = `APK Lab Relay ${VERSION}: APK Browser Lab requests without CORS errors.

Usage: apk-lab-relay [options]
  --port <n>           port on 127.0.0.1 (default ${DEFAULT_PORT}; saved)
  --origin <url>       a page that may use the relay (repeat for several; saved; default: the published lab and a local copy)
  --ca <file.pem>      also trust the certificates of this file (repeat for several; a server with an internal CA)
  --no-open            do not open the status page in the browser
  --config-dir <dir>   keep the settings in this folder instead of the system's (also APK_LAB_RELAY_CONFIG_DIR)
  --platform <p>       android | ios | both | none (default ${DEFAULT_PLATFORM}; saved): android makes the lab page an adb device
                       (APK-LAB, listed by adb and Android Studio); ios also lets a local iOS Browser Lab (port 8771) use the relay
  --adb-port <n>       the device's adb port, odd, 5555 to 5585 (default 5555, or the next free one; saved)
  --device-name <name> the device's name for adb and Android Studio (default ${DEFAULT_DEVICE_NAME}; saved)
  --version, --help`;
function parseArguments(argv) {
  const options = { port: null, origins: [], ca: [], ignored: [], open: true, configDir: null, platform: null, adbPort: null, deviceName: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i], value = () => { if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`); return argv[++i]; };
    if (arg === '--port') options.port = Number(value());
    else if (arg === '--origin') options.origins.push(value().replace(/\/$/, ''));
    else if (arg === '--ca') options.ca.push(path.resolve(value()));
    else if (arg === '--token') { value(); options.ignored.push(arg); }   // older versions: the relay has no token any more
    else if (arg === '--new-token') options.ignored.push(arg);
    else if (arg === '--allow-private' || arg === '--no-allow-private') continue;   // older versions blocked private destinations; every destination is reachable now, so the option does nothing
    else if (arg === '--no-open') options.open = false;
    else if (arg === '--config-dir') options.configDir = path.resolve(value());
    else if (arg === '--platform') options.platform = value().toLowerCase();
    else if (arg === '--android') options.platform = 'android';
    else if (arg === '--adb-port') options.adbPort = Number(value());
    else if (arg === '--device-name') options.deviceName = value().trim();
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--version' || arg === '-v') options.version = true;
    else if (arg.startsWith('-psn_')) continue;   // macOS adds a process serial number when the app is opened from Finder
    else throw new Error(`unknown option: ${arg}`);
  }
  if (options.port !== null && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) throw new Error('--port must be 1 to 65535');
  if (options.platform !== null && !PLATFORMS.includes(options.platform)) throw new Error(`--platform must be one of ${PLATFORMS.join(', ')}`);
  if (options.adbPort !== null && (!Number.isInteger(options.adbPort) || options.adbPort < 5555 || options.adbPort > 5585 || options.adbPort % 2 === 0)) throw new Error('--adb-port must be an odd number from 5555 to 5585 (the ports adb looks for emulators on)');
  if (options.deviceName !== null && !/^[A-Za-z0-9 ._-]{1,40}$/.test(options.deviceName)) throw new Error('--device-name: 1 to 40 letters, digits, spaces, dots, dashes or underscores');
  for (const file of options.ca) { try { readFileSync(file); } catch (error) { throw new Error(`--ca ${file}: ${error.message}`); } }
  for (const origin of options.origins) { let parsed; try { parsed = new URL(origin); } catch { throw new Error(`invalid --origin: ${origin}`); } if (parsed.origin !== origin) throw new Error(`--origin must be only scheme, host and port (e.g. ${parsed.origin})`); }
  return options;
}
/** The settings of this run: saved ones, overridden by the command line (which is saved for the next runs). A token saved by an older version is not read and not kept. */
function resolveSettings(saved, options) {
  const settings = { port: options.port ?? (Number.isInteger(saved.port) && saved.port >= 1 && saved.port <= 65535 ? saved.port : DEFAULT_PORT), origins: options.origins.length ? options.origins : Array.isArray(saved.origins) && saved.origins.length ? saved.origins.map(String) : DEFAULT_ORIGINS,
    platform: options.platform ?? (PLATFORMS.includes(saved.platform) ? saved.platform : DEFAULT_PLATFORM) };
  const adbPort = options.adbPort ?? (Number.isInteger(saved.adbPort) && saved.adbPort >= 5555 && saved.adbPort <= 5585 && saved.adbPort % 2 ? saved.adbPort : null);
  const deviceName = options.deviceName ?? (typeof saved.deviceName === 'string' && /^[A-Za-z0-9 ._-]{1,40}$/.test(saved.deviceName) ? saved.deviceName : null);
  if (adbPort !== null) settings.adbPort = adbPort;
  if (deviceName !== null) settings.deviceName = deviceName;
  return settings;
}
/** The adb server's port when it is not 5037 (ANDROID_ADB_SERVER_PORT, as adb itself reads it), or null. */
const adbServerPort = (env = process.env) => { const port = Number(env.ANDROID_ADB_SERVER_PORT); return Number.isInteger(port) && port > 0 && port < 65536 ? port : null; };
/** The origins this run allows: the settings' list, plus a local iOS Browser Lab's when the platform includes iOS. */
const originsFor = settings => platformsOf(settings.platform).includes('ios') ? [...new Set([...settings.origins, ...IOS_ORIGINS])] : settings.origins;
function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try { const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true }); child.on('error', () => {}); child.unref(); } catch { /* no browser to open: the address is printed */ }
}
const pause = () => new Promise(resolve => { if (!process.stdin.isTTY) return resolve(); process.stdout.write('\nPress Enter to exit.'); process.stdin.resume(); process.stdin.once('data', () => resolve()); });

async function main(argv = process.argv.slice(2), { ephemeral = false } = {}) {
  let options;
  try { options = parseArguments(argv); } catch (error) { console.error(`${error.message}\n\n${HELP}`); await pause(); process.exitCode = 2; return; }
  if (options.help) { console.log(HELP); return; }
  if (options.version) { console.log(VERSION); return; }
  const persist = !ephemeral || Boolean(options.configDir);
  const dir = options.configDir ?? configDir(), settings = resolveSettings(persist ? loadSettings(dir) : {}, options);
  const saved = persist ? saveSettings(dir, settings) : true;
  const origins = originsFor(settings), platforms = platformsOf(settings.platform);
  const server = createRelay({ origins, port: settings.port, ca: options.ca.length ? caFromFiles(options.ca) : null, platform: settings.platform,
    adb: { ...(settings.adbPort ? { port: settings.adbPort } : {}), ...(settings.deviceName ? { name: settings.deviceName } : {}), ...(adbServerPort() ? { adbServerPort: adbServerPort() } : {}) } });
  const page = `http://127.0.0.1:${settings.port}/`;
  server.on('error', async error => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${settings.port} is already in use. If it is another APK Lab Relay, use that one (${page}); otherwise start with --port <another>.`);
      if (options.open) openBrowser(page);
    } else console.error(`Could not start: ${error.message}`);
    await pause(); process.exit(1);
  });
  server.listen(settings.port, '127.0.0.1', () => {
    console.log(`APK Lab Relay ${VERSION} on http://127.0.0.1:${settings.port} (only this computer can reach it)`);
    console.log(`Allowed pages: ${origins.join(', ')}`);
    console.log(`Platform: ${platforms.length ? platforms.join(' + ') : 'none (requests only)'}`);
    if (platforms.includes('android')) console.log(`adb device: ${settings.deviceName ?? DEFAULT_DEVICE_NAME}, on 127.0.0.1:${settings.adbPort ?? 5555} (or the next free emulator port) as soon as the lab page connects`);
    if (platforms.includes('ios')) console.log(`iOS simulator (xcrun simctl): ${DEFAULT_IOS_DEVICE_NAME}, active as soon as the iOS Browser Lab page connects`);
    console.log('Destinations: any (the internet, this computer and the local network)');
    if (settings.port === DEFAULT_PORT) console.log('\nNothing to copy: the lab finds this relay by itself (leave Controls > Network > Proxy and relay empty).\n');
    else console.log(`\nThe lab looks for a relay on port ${DEFAULT_PORT} only. On this port, paste into Controls > Network > Proxy and relay:\n  ${proxyAddress(settings.port)}\n`);
    if (options.ignored.length) console.log(`${[...new Set(options.ignored)].join(', ')}: ignored, the relay needs no token any more`);
    console.log(`Status page: ${page}${saved ? '' : '\n(the settings could not be saved: give the options again next time)'}`);
    console.log('Keep this window open while you use the lab. Ctrl+C stops it.');
    if (options.open) openBrowser(page);
  });
  const stop = () => { server.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

module.exports = { VERSION, MUX_VERSION, RELAY_NAME, DEFAULT_PORT, DEFAULT_ORIGINS, PLATFORMS, IOS_ORIGINS, platformsOf, originsFor, NO_IDENTITY_CODE, FEATURES, createRelay, relayRoute, proxyAddress, caFromFiles, identityId, configDir, loadSettings, saveSettings, parseArguments, resolveSettings, main };
const isSea = (() => { try { return require('node:sea').isSea(); } catch { return false; } })();   // the single executable built by scripts/build-sea.mjs
const isStdin = typeof module !== 'undefined' && (module.id === '[stdin]' || module.id === '[eval]');   // piped from curl (curl -fsSL .../tools/apk-lab-relay.cjs | node)
if (isSea || require.main === module) main();
else if (isStdin) main(process.argv.slice(2), { ephemeral: true });
