// Endpoint mocks and Blocked calls (Controls › Network): debugging tools the user sets, applied by the Worker's fetch transport (engines/binary/net-transport.mjs)
// to the app's URLSession requests. Same rule model as the Android lab's page (its src/endpoint-mocks.js and src/blocked-calls.js; the URL pattern and query
// matching are copied from there, see ORIGIN.md):
//   - a Blocked call is NOT made: the app gets at once the failure of a connection that cannot be made, NSURLErrorCannotConnectToHost (-1004), or
//     NSURLErrorCannotFindHost (-1003) for a host rule. It comes first, before the mocks, the allowed hosts, offline mode and Redirect hosts.
//   - an Endpoint mock is ANSWERED BY THE LAB with the configured status, headers and body (after its delay) and never reaches the network; the first enabled
//     match in list order answers, after the blocked calls and before the allowed hosts, offline mode and Redirect hosts.
// Never silent: every hit is marked on the request in the Network panel ("mocked by" / "blocked by you"), counted, written to the trace (the first hit of
// each rule) and listed in the diagnostics summary. DOM-free: shared by the page (editing, storage) and the Worker (matching).
//
// mock:  { id, enabled, name, method ('ANY'|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS), url (pattern), query ('ignore'|'exact'), bodyContains, status, headers: [{ name, value }], body (text), delayMs }
// block: { id, enabled, scope: 'endpoint'|'host', name, method, url, query, host }
// URL pattern: "http(s)://host[:port]/path[?query]" or "/path[?query]" (any host). A host label may be "*" ("*.example.com"); a path segment "*" is one segment,
// "*" inside a segment is any text without "/", "**" is any number of segments. No port: any port. Query "exact": exactly the pattern's parameters (any order,
// a value "*" takes any value); "ignore": not looked at.
export const METHODS = ['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
export const MAX_RULES = 50;
const HOST_PATTERN = /^(\*|[a-z0-9]([a-z0-9-]*[a-z0-9])?)(\.(\*|[a-z0-9]([a-z0-9-]*[a-z0-9])?))*$/i, IPV6 = /^\[[0-9a-f:.]+\]$/i;
const safeDecode = (t) => { try { return decodeURIComponent(t); } catch { return t; } };
const escapeRe = (t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
let counter = 0;
export const newId = (p) => `${p}-${Date.now().toString(36)}-${(++counter).toString(36)}`;
export const defaultMock = () => ({ id: newId('m'), enabled: true, name: '', method: 'ANY', url: '', query: 'ignore', bodyContains: '', status: 200, headers: [{ name: 'Content-Type', value: 'application/json' }], body: '', delayMs: 0 });
export const defaultBlock = (scope = 'endpoint') => ({ id: newId('b'), enabled: true, scope, name: '', method: 'ANY', url: '', query: 'ignore', host: '' });

/** The URL pattern compiled: { scheme, host, port, path, query, hostRe, pathRe } or { error }. */
export function parsePattern(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { error: 'Enter the URL or the path (e.g. https://api.example.com/v1/* or /v1/users/*).' };
  if (/\s/.test(raw)) return { error: 'The URL cannot contain spaces.' };
  if (raw.includes('#')) return { error: 'The URL cannot have a fragment (#): it is not sent in the request.' };
  let scheme = null, host = null, port = null, rest = raw;
  const full = /^([a-z][a-z0-9+.-]*):\/\/([^/?]*)(.*)$/i.exec(raw);
  if (full) {
    scheme = full[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return { error: 'Use http:// or https:// (or a path starting with / for any host).' };
    const authority = /^(\[[^\]]+\]|[^:@]+)(?::(\d{1,5}))?$/.exec(full[2]);
    if (!authority) return { error: 'Invalid host: use a name, *.domain, an IP or host:port.' };
    host = authority[1].toLowerCase(); port = authority[2] === undefined ? null : Number(authority[2]);
    if (!(HOST_PATTERN.test(host) || IPV6.test(host))) return { error: 'Invalid host: use a name, *.domain, an IP or host:port.' };
    if (port !== null && (port < 1 || port > 65535)) return { error: 'Invalid port: use a number from 1 to 65535.' };
    rest = full[3];
  } else if (!raw.startsWith('/')) return { error: 'Start with http://, https:// or / (a path on any host).' };
  const mark = rest.indexOf('?'), path = (mark >= 0 ? rest.slice(0, mark) : rest) || '/', query = mark >= 0 ? rest.slice(mark + 1) : null;
  if (!path.startsWith('/')) return { error: 'The path must start with /.' };
  const segments = safeDecode(path).split('/').slice(1);
  if (segments.some((s) => s.includes('**') && s !== '**')) return { error: '"**" must take a whole segment (e.g. /v1/**/details).' };
  let pathSource = '';
  for (const s of segments) pathSource += s === '**' ? '(?:/[^/]*)*' : '/' + (s === '*' ? '[^/]+' : escapeRe(s).replaceAll('*', '[^/]*'));
  const hostRe = host && !IPV6.test(host) ? new RegExp('^' + host.split('.').map((l) => (l === '*' ? '[^.]+' : escapeRe(l))).join('\\.') + '$') : null;
  return { scheme, host, port, path, query, hostRe, pathRe: new RegExp('^' + (pathSource || '/') + '$') };
}
const queryList = (text) => { const out = []; for (const [n, v] of new URLSearchParams(text)) out.push([n, v]); return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)); };
export function sameQuery(patternQuery, requestQuery) {
  const want = queryList(patternQuery ?? ''), have = queryList(requestQuery ?? '');
  if (want.length !== have.length) return false;
  const pool = [...have];
  for (const [n, v] of want) { const at = pool.findIndex(([a, b]) => a === n && (v === '*' || b === v)); if (at < 0) return false; pool.splice(at, 1); }
  return true;
}
const hostRule = (input) => { const h = String(input ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); const m = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(h); if (!m || !(HOST_PATTERN.test(m[1]) || IPV6.test(m[1]))) return { error: 'Enter a host name, *.domain or an IP, optionally with :port.' }; return { host: m[1], port: m[2] ? Number(m[2]) : null, hostRe: new RegExp('^' + m[1].split('.').map((l) => (l === '*' ? '[^.]+' : escapeRe(l))).join('\\.') + '$') }; };

/** A rule's problem in words, or null. */
export function validate(rule, kind) {
  if (kind === 'block' && rule.scope === 'host') return hostRule(rule.host).error ?? null;
  const p = parsePattern(rule.url); if (p.error) return p.error;
  if (!METHODS.includes(rule.method)) return `Unknown method ${rule.method}.`;
  if (kind === 'mock') {
    if (!Number.isInteger(rule.status) || rule.status < 100 || rule.status > 599) return 'The status must be a number from 100 to 599.';
    if (!Number.isFinite(rule.delayMs) || rule.delayMs < 0 || rule.delayMs > 600000) return 'The delay must be from 0 to 600000 ms.';
    for (const h of rule.headers ?? []) if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(h.name ?? '')) return `Invalid header name "${h.name}".`;
  }
  return null;
}
export const label = (r) => (String(r?.name ?? '').trim() || (r?.scope === 'host' ? `host ${r.host ?? ''}` : `${r?.method ?? 'ANY'} ${r?.url ?? ''}`)).slice(0, 160);

/** The rules compiled for matching (invalid or disabled ones left out). */
export function compile({ mocks = [], blocks = [] } = {}) {
  const ok = (r, kind) => r?.enabled !== false && !validate(r, kind);
  return {
    mocks: mocks.filter((m) => ok(m, 'mock')).map((m) => ({ rule: m, p: parsePattern(m.url) })),
    blocks: blocks.filter((b) => ok(b, 'block')).map((b) => ({ rule: b, p: b.scope === 'host' ? hostRule(b.host) : parsePattern(b.url) })),
  };
}
const urlMatches = (p, rule, url, method, bodyText) => {
  if (rule.method && rule.method !== 'ANY' && rule.method !== method) return false;
  if (p.scheme && p.scheme !== url.protocol.slice(0, -1)) return false;
  if (p.host && !(p.hostRe ? p.hostRe.test(url.hostname.toLowerCase()) : p.host === url.hostname.toLowerCase())) return false;
  if (p.port !== null && p.port !== undefined && p.port !== Number(url.port || (url.protocol === 'https:' ? 443 : 80))) return false;
  if (!p.pathRe.test(safeDecode(url.pathname))) return false;
  if (rule.query === 'exact' && !sameQuery(p.query, url.search.slice(1))) return false;
  if (rule.bodyContains && !(bodyText ?? '').includes(rule.bodyContains)) return false;
  return true;
};
/** The first block that matches the request, or null. */
export function matchBlock(compiled, url, method) {
  for (const b of compiled.blocks) {
    if (b.rule.scope === 'host') { if (b.p.hostRe.test(url.hostname.toLowerCase()) && (b.p.port === null || b.p.port === Number(url.port || (url.protocol === 'https:' ? 443 : 80)))) return b.rule; }
    else if (urlMatches(b.p, b.rule, url, method, null)) return b.rule;
  }
  return null;
}
/** The first enabled mock that matches, in list order, or null. */
export function matchMock(compiled, url, method, bodyText) { for (const m of compiled.mocks) if (urlMatches(m.p, m.rule, url, method, bodyText)) return m.rule; return null; }
