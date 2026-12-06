// Controls › Network › Redirect hosts, Endpoint mocks and Blocked calls: the Android lab's own panels (lib/host-map-panel.js, lib/endpoint-mocks-panel.js with its
// dialog #em-dialog, lib/blocked-calls-panel.js; copied by tools/sync-from-android.sh), given what they expect from the Android page:
//   - `vm`: the running engine. The iOS engine reads the rules with the network settings at each request (app.mjs pushEnvironment), so applying a list is sending
//     the settings again; the status of each rule is its validation, and its hits are counted from the Network panel's entries (net-transport.mjs marks each
//     request with the mock, block or redirect rule that took it).
//   - the open app's key (bundle id), as the Android page gives the package name: mocks and blocked calls are kept per app in localStorage
//     (iosweb-endpoint-mocks-v1:<key>, iosweb-blocked-calls-v1:<key>; large bodies in IndexedDB iosweb-mock-bodies); Redirect hosts are a device setting.
// Lists saved by the earlier iOS panel (iosweb-net-rules-v1:<key> = { mocks, blocks }) are read once into the new keys and then removed.
import { createEndpointMocksPanel } from './lib/endpoint-mocks-panel.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';
import { createBlockedCallsPanel } from './lib/blocked-calls-panel.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';
import { createHostMapPanel } from './lib/host-map-panel.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';
import { validateMock, normalizeMock, saveMocks, MAX_MOCKS, STORAGE_PREFIX as MOCKS_PREFIX } from './lib/endpoint-mocks.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';
import { validateBlock, normalizeBlock, saveBlocks, MAX_BLOCKS, STORAGE_PREFIX as BLOCKS_PREFIX } from './lib/blocked-calls.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';
import { mockLabel } from './lib/endpoint-mocks.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';
import { blockLabel } from './lib/blocked-calls.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';
import { sanitizeHostMap } from './lib/host-map.js?b=d09128587cfd8213d954cea7d345fd63e6de33e4';

export const LEGACY_KEY = 'iosweb-net-rules-v1:';

/** Moves the lists the earlier iOS panel kept for `key` into the Android panels' keys (only when those have nothing yet). Returns what was moved, or null. */
export function migrateLegacyRules(key, storage = globalThis.localStorage) {
  try {
    const old = storage?.getItem(LEGACY_KEY + key); if (old == null) return null;
    const data = JSON.parse(old), moved = { mocks: 0, blocks: 0 };
    if (storage.getItem(MOCKS_PREFIX + key) == null && Array.isArray(data?.mocks)) { saveMocks(key, data.mocks.slice(0, MAX_MOCKS).map(normalizeMock), storage); moved.mocks = data.mocks.length; }
    if (storage.getItem(BLOCKS_PREFIX + key) == null && Array.isArray(data?.blocks)) { saveBlocks(key, data.blocks.slice(0, MAX_BLOCKS).map(normalizeBlock), storage); moved.blocks = data.blocks.length; }
    storage.removeItem(LEGACY_KEY + key);
    return moved;
  } catch { return null; }
}

export function createNetRulesPanel({ $, onChange, trace = () => {}, entries = () => [], getHostMap, setHostMap }) {
  let appKey = null, applied = Promise.resolve();
  const statusOf = (check) => (list) => list.map((rule) => { const { errors } = check(rule); return { id: rule.id, state: errors.length ? 'invalid' : rule.enabled ? 'active' : 'disabled', hits: count(rule.scope !== undefined && rule.status === undefined ? 'blockId' : 'mockId', rule.id), ...(errors.length ? { error: errors.map((e) => e.message).join(' ') } : {}) }; });
  const count = (field, id) => entries().filter((e) => e[field] === id && e.done).length;
  const vm = {
    worker: true,
    async setEndpointMocks(list) { queueMicrotask(() => onChange()); return statusOf(validateMock)(list); },
    async setBlockedCalls(list) { queueMicrotask(() => onChange()); return statusOf(validateBlock)(list); },
  };
  const mocks = createEndpointMocksPanel({ $, vm });
  const blocks = createBlockedCallsPanel({ $, vm, trace: (line) => trace(line) });
  const hostMap = createHostMapPanel({ $, get: () => getHostMap(), set: (rules) => { setHostMap(sanitizeHostMap(rules)); } });

  /** The rules as they are now: { mocks, blocks } as the engine reads them. */
  const rules = () => ({ mocks: mocks.exportMocks(), blocks: blocks.exportRules() });
  return {
    /** Another app (its key; '' with none open): its lists are loaded and sent to the engine. */
    setApp(key) {
      appKey = key || null;
      if (appKey) { const moved = migrateLegacyRules(appKey); if (moved && (moved.mocks || moved.blocks)) trace(`Controls › Network: ${moved.mocks} endpoint mocks and ${moved.blocks} blocked call rules of ${appKey} read from the earlier storage`); }
      const inventory = appKey ? { packageName: appKey } : null;
      applied = Promise.all([mocks.attach(inventory), blocks.attach(inventory)]).then(() => onChange());
      return applied;
    },
    get ready() { return applied; },
    get rules() { return rules(); },
    get appKey() { return appKey; },
    /** The Network panel's entries changed: the rows' counts follow. */
    refreshHits() {
      const list = entries();
      const ids = (field) => { const m = new Map(); for (const e of list) if (e[field] && e.done) m.set(e[field], (m.get(e[field]) ?? 0) + 1); return [...m].map(([id, hits]) => ({ id, hits })); };
      mocks.hits(ids('mockId')); blocks.hits(ids('blockId'));
      const red = new Map();
      for (const e of list) {
        if (!e.redirectKey) continue;
        const r = red.get(e.redirectKey) ?? { key: e.redirectKey, hits: 0, responses: 0, failures: 0, closed: 0, lastFailure: null }; red.set(e.redirectKey, r);
        r.hits++; if (e.error) { r.failures++; r.lastFailure = e.error; } else if (e.done && e.status != null) r.responses++;
      }
      hostMap.hits([...red.values()]);
    },
    /** A new run: the Redirect hosts counts start again (the mocks and blocks count the entries of the Network panel). */
    resetHits() { hostMap.resetHits(); },
    /** The device settings changed elsewhere (reset, import): show their Redirect hosts. */
    refreshHostMap() { hostMap.refresh(); },
    /** Active rules, for the diagnostics summary and the trace. */
    active() {
      const r = rules();
      return { mocks: r.mocks.filter((m) => m.enabled && !validateMock(m, { checkBody: false }).errors.length).map(mockLabel), blocks: r.blocks.filter((b) => b.enabled && !validateBlock(b).errors.length).map(blockLabel), redirects: hostMap.activeLines() };
    },
    /** The per-app part of Export (the Android lab's package part): { name, mocks, blockedCalls }, or null with no app. */
    exportPackage() { return appKey ? { name: appKey, mocks: mocks.exportMocks().map(({ bodyRef, ...m }) => m), blockedCalls: blocks.exportRules() } : null; },
    /** Checks the per-app part of an imported file; the problem in words, or null. */
    checkPackage(pkg) {
      if (pkg == null) return null;
      if (typeof pkg !== 'object' || Array.isArray(pkg)) return 'package: not an object';
      if (pkg.mocks !== undefined) { if (!Array.isArray(pkg.mocks) || pkg.mocks.length > MAX_MOCKS) return `package.mocks: a list of at most ${MAX_MOCKS} mocks`; for (const [i, m] of pkg.mocks.entries()) { const { errors } = validateMock(m); if (errors.length) return `package.mocks[${i}]: ${errors[0].message}`; } }
      if (pkg.blockedCalls !== undefined) { if (!Array.isArray(pkg.blockedCalls) || pkg.blockedCalls.length > MAX_BLOCKS) return `package.blockedCalls: a list of at most ${MAX_BLOCKS} rules`; for (const [i, b] of pkg.blockedCalls.entries()) { const { errors } = validateBlock(b); if (errors.length) return `package.blockedCalls[${i}]: ${errors[0].message}`; } }
      if (!appKey && (pkg.mocks?.length || pkg.blockedCalls?.length)) return 'the file has mocks or blocked calls of an app: open that app first (they are kept per app)';
      return null;
    },
    /** Applies a checked per-app part (each list it carries replaces the open app's). */
    importPackage(pkg) { if (!pkg) return; if (pkg.mocks !== undefined) mocks.replaceMocks(pkg.mocks); if (pkg.blockedCalls !== undefined) blocks.replaceAll(pkg.blockedCalls); },
    /** Writes the lists now (tests; the panels write after a pause). */
    async flush() { await mocks.flush(); blocks.flush(); },
    panels: { mocks, blocks, hostMap },
  };
}
