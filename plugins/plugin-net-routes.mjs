// Page-side dynamic network route manager for extensions (`lab.route` / `lab.unroute` / `lab.routes`).
export const ROUTE_LIMITS = Object.freeze({
  perOwner: 32,
  total: 64,
  maxPending: 32,
  timeoutMs: 10000,
  body: 1024 * 1024,
  headerBytes: 16384,
});

export function compileRoutePattern(rawPattern) {
  const s = String(rawPattern ?? '').trim();
  if (!s) throw Object.assign(new Error('Pass a URL pattern or /regex/ string to lab.route().'), { code: 'bad-args' });
  if (s.length > 500) throw Object.assign(new Error('URL pattern is too long (max 500 chars).'), { code: 'bad-args' });
  const re = /^\/(.+)\/([a-z]*)$/.exec(s);
  if (re) {
    try { new RegExp(re[1], re[2].replace(/[^imsu]/g, '')); }
    catch { throw Object.assign(new Error(`Invalid route regex: ${s}`), { code: 'bad-args' }); }
  }
  return s;
}

export function validateRouteFulfill(payload = {}) {
  const status = payload.status === undefined ? 200 : Number(payload.status);
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    throw Object.assign(new Error(`Invalid status code for route.fulfill: ${payload.status}`), { code: 'bad-args' });
  }
  const headers = {};
  let headerBytes = 0;
  for (const [k, v] of Object.entries(payload.headers ?? {})) {
    const ks = String(k), vs = String(v);
    headerBytes += ks.length + vs.length + 4;
    if (headerBytes > ROUTE_LIMITS.headerBytes) {
      throw Object.assign(new Error('Response headers exceed 16 KiB limit.'), { code: 'bad-args' });
    }
    headers[ks] = vs;
  }
  let bodyText = null, bodyBase64 = null;
  if (payload.json !== undefined) {
    bodyText = JSON.stringify(payload.json);
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
    }
  } else if (payload.bodyBase64 !== undefined) {
    bodyBase64 = String(payload.bodyBase64);
    if (bodyBase64.length * 0.75 > ROUTE_LIMITS.body) {
      throw Object.assign(new Error('Response body exceeds 1 MiB limit.'), { code: 'bad-args' });
    }
  } else if (payload.body !== undefined && payload.body !== null) {
    if (payload.body instanceof Uint8Array) {
      if (payload.body.length > ROUTE_LIMITS.body) throw Object.assign(new Error('Response body exceeds 1 MiB limit.'), { code: 'bad-args' });
      let bin = '';
      for (let i = 0; i < payload.body.length; i++) bin += String.fromCharCode(payload.body[i]);
      bodyBase64 = btoa(bin);
    } else {
      bodyText = String(payload.body);
      if (bodyText.length > ROUTE_LIMITS.body) throw Object.assign(new Error('Response body exceeds 1 MiB limit.'), { code: 'bad-args' });
    }
  }
  return {
    action: 'fulfill',
    status,
    headers,
    ...(bodyText !== null ? { bodyText } : {}),
    ...(bodyBase64 !== null ? { bodyBase64 } : {}),
  };
}

export class NetRouteController {
  #routes = new Map(); // id -> { id, owner, pattern, method }
  #pending = new Map(); // routeReqId -> { owner, timer, settle }
  #nextId = 1;
  #syncFn = null;
  #onChange = null;

  constructor({ onSync = null, onChange = null } = {}) {
    this.#syncFn = onSync;
    this.#onChange = onChange;
  }

  setSync(fn) {
    this.#syncFn = fn;
    this.#pushSync();
  }

  add({ owner, pattern, method = null }) {
    const pat = compileRoutePattern(pattern);
    if (this.#routes.size >= ROUTE_LIMITS.total) {
      throw Object.assign(new Error(`Network route limit (${ROUTE_LIMITS.total}) reached.`), { code: 'limit' });
    }
    let count = 0;
    for (const r of this.#routes.values()) if (r.owner === owner) count++;
    if (count >= ROUTE_LIMITS.perOwner) {
      throw Object.assign(new Error(`Extension reached its limit of ${ROUTE_LIMITS.perOwner} routes.`), { code: 'limit' });
    }
    const id = `route_${this.#nextId++}`;
    const entry = {
      id,
      owner,
      pattern: pat,
      method: method ? String(method).toUpperCase() : null,
    };
    this.#routes.set(id, entry);
    this.#pushSync();
    this.#onChange?.(this.list());
    return { ...entry };
  }

  remove({ owner, id }) {
    const entry = this.#routes.get(String(id ?? ''));
    if (!entry) return { removed: false };
    if (owner !== undefined && entry.owner !== owner) {
      throw Object.assign(new Error('Cannot remove another extension’s route.'), { code: 'forbidden' });
    }
    this.#routes.delete(entry.id);
    for (const [reqId, p] of this.#pending.entries()) {
      if (p.routeId === entry.id) p.settle({ action: 'continue' });
    }
    this.#pushSync();
    this.#onChange?.(this.list());
    return { removed: true, id: entry.id };
  }

  clearOwner(owner) {
    let removed = 0;
    for (const [id, r] of this.#routes.entries()) {
      if (r.owner !== owner) continue;
      this.#routes.delete(id);
      removed++;
    }
    for (const [reqId, p] of this.#pending.entries()) {
      if (p.owner === owner) p.settle({ action: 'continue' });
    }
    if (removed) {
      this.#pushSync();
      this.#onChange?.(this.list());
    }
    return removed;
  }

  clearAll() {
    this.#routes.clear();
    for (const p of this.#pending.values()) p.settle({ action: 'continue' });
    this.#pending.clear();
    this.#pushSync();
    this.#onChange?.([]);
  }

  list(owner = null) {
    const out = [];
    for (const r of this.#routes.values()) {
      if (owner && r.owner !== owner) continue;
      out.push({ ...r });
    }
    return out;
  }

  async handleWorkerEvent(ev, dispatchToOwner, sendDecision) {
    const { routeReqId, routeId, owner, request } = ev ?? {};
    const route = this.#routes.get(routeId);
    if (!route || this.#pending.size >= ROUTE_LIMITS.maxPending) {
      sendDecision?.({ routeReqId, decision: { action: 'continue' } });
      return;
    }
    let settled = false;
    const settle = (decision) => {
      if (settled) return;
      settled = true;
      const item = this.#pending.get(routeReqId);
      if (item) {
        clearTimeout(item.timer);
        this.#pending.delete(routeReqId);
      }
      sendDecision?.({ routeReqId, decision: decision ?? { action: 'continue' } });
    };
    const timer = setTimeout(() => settle({ action: 'continue' }), ROUTE_LIMITS.timeoutMs);
    this.#pending.set(routeReqId, { owner, routeId, timer, settle });
    try {
      const decision = await dispatchToOwner({ routeReqId, routeId, owner, request });
      settle(decision);
    } catch {
      settle({ action: 'continue' });
    }
  }

  #pushSync() {
    this.#syncFn?.(this.list());
  }
}
