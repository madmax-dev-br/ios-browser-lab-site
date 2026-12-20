// Offline IndexedDB App Data adapter for iOS Browser Lab (used by app-data-panel.mjs when no app process is currently
// running, e.g. right after loading an app or after Stop/Home, so the user can inspect and edit persisted UserDefaults,
// @AppStorage, Keychain and container files even before tapping Run).
// Speaks the exact same RPC payload/response contract as macho/app-storage-host.js.

import {
  loadContainerChecked,
  saveContainer,
  loadKV,
  saveKV,
  loadSystemChecked,
  saveSystem,
  persistable,
} from './engines/binary/container-store.mjs?b=940a6319094fd945470003a813a9445ae3f2c4c2';
import { parsePlist } from './ios/plist.mjs?b=940a6319094fd945470003a813a9445ae3f2c4c2';

export const PREF_TYPES = ['string', 'int', 'float', 'boolean', 'date', 'data', 'json'];
const HOME = '/private/var/mobile/Containers/Data/Application/00000000-0000-4000-8000-000000000001';
const SQLITE_MAGIC = [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00];
const DB_SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal', '-mj'];
const MAX_TEXT_EDIT_BYTES = 512 * 1024;
const MAX_HEX_PREVIEW_BYTES = 4096;

const KEYCHAIN_CLASS_LABELS = {
  genp: 'Generic Password',
  inet: 'Internet Password',
  keys: 'Key',
  cert: 'Certificate',
  idnt: 'Identity',
};

const rawUtf8Dec = new TextDecoder('utf-8', { fatal: false });
const rawUtf8DecStrict = new TextDecoder('utf-8', { fatal: true });
const needsCopy = (b) => b?.buffer?.resizable === true || (typeof SharedArrayBuffer !== 'undefined' && b?.buffer instanceof SharedArrayBuffer);
const utf8Dec = { decode: (b) => rawUtf8Dec.decode(needsCopy(b) ? b.slice() : b) };
const utf8DecStrict = { decode: (b) => rawUtf8DecStrict.decode(needsCopy(b) ? b.slice() : b) };
const utf8Enc = new TextEncoder();

function fail(message) {
  throw Object.assign(new Error(String(message)), { kind: 'app-data' });
}

function bytesToHex(bytes, maxLen = bytes.length) {
  const n = Math.min(bytes.length, maxLen);
  let out = '';
  for (let i = 0; i < n; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hexStr) {
  const clean = String(hexStr ?? '').replace(/\s+/g, '');
  if (!/^([0-9a-f]{2})*$/i.test(clean)) fail('Binary data must be valid hexadecimal bytes');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(bin);
}

function base64ToBytes(b64) {
  const clean = String(b64 ?? '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) fail('Invalid base64 data');
  const bin = globalThis.atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function isSqliteBytes(bytes) {
  if (!bytes || bytes.length < 16) return false;
  for (let i = 0; i < 16; i++) if (bytes[i] !== SQLITE_MAGIC[i]) return false;
  return true;
}

function isBinaryPlistBytes(bytes) {
  return !!(bytes && bytes.length >= 8
    && bytes[0] === 0x62 && bytes[1] === 0x70 && bytes[2] === 0x6c && bytes[3] === 0x69
    && bytes[4] === 0x73 && bytes[5] === 0x74 && bytes[6] === 0x30 && bytes[7] === 0x30);
}

function looksUtf8Text(bytes) {
  if (!bytes || !bytes.length) return true;
  const sample = bytes.length > 8192 ? bytes.subarray(0, 8192) : bytes;
  let ctrl = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) ctrl++;
  }
  if (ctrl / sample.length > 0.05) return false;
  try { utf8DecStrict.decode(sample); return true; } catch { return false; }
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function serializeXmlPlist(value) {
  const render = (v, indent) => {
    const pad = '  '.repeat(indent);
    if (v === true) return `${pad}<true/>`;
    if (v === false) return `${pad}<false/>`;
    if (typeof v === 'bigint') return `${pad}<integer>${v.toString()}</integer>`;
    if (v && typeof v === 'object' && typeof v.__plistFloat === 'number') {
      const n = v.__plistFloat;
      return `${pad}<real>${Number.isInteger(n) ? `${n}.0` : String(n)}</real>`;
    }
    if (typeof v === 'number') {
      return Number.isInteger(v) && Number.isSafeInteger(v)
        ? `${pad}<integer>${v}</integer>`
        : `${pad}<real>${Number.isFinite(v) ? v : 0}</real>`;
    }
    if (v instanceof Date) {
      const iso = Number.isNaN(v.getTime()) ? new Date(0).toISOString() : v.toISOString();
      return `${pad}<date>${iso.replace(/\.\d{3}Z$/, 'Z')}</date>`;
    }
    if (v instanceof Uint8Array) return `${pad}<data>${bytesToBase64(v)}</data>`;
    if (typeof v === 'string') return `${pad}<string>${escapeXml(v)}</string>`;
    if (Array.isArray(v)) {
      if (!v.length) return `${pad}<array/>`;
      return `${pad}<array>\n${v.map((item) => render(item, indent + 1)).join('\n')}\n${pad}</array>`;
    }
    if (v && typeof v === 'object') {
      const entries = Object.entries(v).filter(([, val]) => val !== undefined && val !== null);
      if (!entries.length) return `${pad}<dict/>`;
      return `${pad}<dict>\n${entries.map(([k, val]) => `${pad}  <key>${escapeXml(k)}</key>\n${render(val, indent + 1)}`).join('\n')}\n${pad}</dict>`;
    }
    return `${pad}<string>${escapeXml(String(v ?? ''))}</string>`;
  };
  return utf8Enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${render(value, 0)}\n</plist>\n`);
}

function normalizeRelPath(relPath) {
  const parts = String(relPath ?? '').replace(/^\/+/, '').split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.some((p) => p === '..' || p.includes('\0'))) fail('Invalid container path');
  return parts.join('/');
}

function fileKind(relPath, bytes) {
  if (isSqliteBytes(bytes)) return 'sqlite';
  if (/\.plist$/i.test(relPath) || isBinaryPlistBytes(bytes)) return 'plist';
  if (/\.json$/i.test(relPath)) return 'json';
  if (looksUtf8Text(bytes)) return 'text';
  return 'binary';
}

function plistValToPrefEntry(key, val) {
  if (typeof val === 'boolean') return { key, type: 'boolean', value: val };
  if (typeof val === 'bigint') return { key, type: 'int', value: val.toString() };
  if (typeof val === 'number') return Number.isInteger(val) ? { key, type: 'int', value: val } : { key, type: 'float', value: val };
  if (val instanceof Date) return { key, type: 'date', value: Number.isNaN(val.getTime()) ? '' : val.toISOString() };
  if (val instanceof Uint8Array) return { key, type: 'data', value: bytesToHex(val) };
  if (typeof val === 'string') return { key, type: 'string', value: val };
  if (val && typeof val === 'object') {
    const plain = JSON.stringify(val, (_k, x) => (x instanceof Uint8Array ? `<${x.length} bytes>` : x instanceof Date ? x.toISOString() : typeof x === 'bigint' ? x.toString() : x));
    return { key, type: 'json', value: plain };
  }
  return { key, type: 'string', value: String(val ?? '') };
}

function coercePrefValue(type, value) {
  if (type === 'string') return String(value ?? '');
  if (type === 'boolean') {
    if (value === true || value === 'true' || value === 'YES' || value === '1') return true;
    if (value === false || value === 'false' || value === 'NO' || value === '0') return false;
    fail('A boolean must be true or false');
  }
  if (type === 'int') {
    const s = String(value ?? '').trim();
    if (!/^-?\d+$/.test(s)) fail('An int must be an integer');
    const big = BigInt(s);
    if (big < -(2n ** 63n) || big >= 2n ** 63n) fail('An int must fit in 64-bit signed integer range');
    return (big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER)) ? Number(big) : big;
  }
  if (type === 'float') {
    const n = Number(String(value ?? '').trim());
    if (!Number.isFinite(n)) fail('A float must be a finite number');
    return { __plistFloat: n };
  }
  if (type === 'date') {
    const d = new Date(String(value ?? '').trim());
    if (Number.isNaN(d.getTime())) fail('A date must be valid ISO-8601 (e.g. 2026-01-01T00:00:00Z)');
    return d;
  }
  if (type === 'data') return hexToBytes(String(value ?? ''));
  if (type === 'json') {
    try {
      const parsed = JSON.parse(String(value ?? ''));
      if (parsed === null || typeof parsed !== 'object') fail('JSON preference value must be an array or object');
      return parsed;
    } catch (e) { fail(`Invalid JSON: ${e.message}`); }
  }
  fail(`Unknown preference type: ${type}`);
}

function dictToEntries(dict) {
  if (!dict || typeof dict !== 'object') return [];
  return Object.entries(dict).map(([k, v]) => plistValToPrefEntry(k, v)).sort((a, b) => a.key.localeCompare(b.key));
}

function parseKeychainItems(bytes) {
  if (!bytes || !bytes.length) return [];
  let raw;
  try { raw = parsePlist(bytes); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const secClass = String(item?.class ?? 'genp');
    const data = item?.v_Data instanceof Uint8Array ? item.v_Data : null;
    const isText = data ? looksUtf8Text(data) : true;
    const strOf = (k) => {
      const v = item?.[k];
      if (v === undefined || v === null) return '';
      if (v instanceof Uint8Array) return looksUtf8Text(v) ? utf8Dec.decode(v) : bytesToHex(v, 32);
      return String(v);
    };
    return {
      id: item?.persistref instanceof Uint8Array ? bytesToHex(item.persistref) : String(idx),
      index: idx,
      secClass,
      classLabel: KEYCHAIN_CLASS_LABELS[secClass] ?? secClass,
      service: strOf('svce'),
      account: strOf('acct'),
      server: strOf('srvr'),
      port: typeof item?.port === 'number' ? item.port : null,
      path: strOf('path'),
      label: strOf('labl'),
      description: strOf('desc'),
      accessGroup: strOf('agrp'),
      accessible: strOf('pdmn'),
      valueSize: data?.length ?? 0,
      isBinary: !!(data && !isText),
      value: data && isText ? utf8Dec.decode(data) : '',
      valueHex: data ? bytesToHex(data, 4096) : '',
      editable: (secClass === 'genp' || secClass === 'inet') && (isText || (data?.length ?? 0) <= 4096),
    };
  });
}

/** Runs an App Data RPC directly over IndexedDB for `bundleId` when the app is not currently running. */
export async function runOfflineAppStorage(bundleId, payload = {}) {
  if (!bundleId) fail('No app is open.');
  const op = String(payload?.op ?? 'overview');
  const [snapLoaded, kvObj, sysLoaded] = await Promise.all([
    loadContainerChecked(bundleId),
    loadKV(bundleId),
    loadSystemChecked(bundleId),
  ]);
  const snap = snapLoaded.snapshot ? { ...snapLoaded.snapshot } : {};
  const kv = { ...kvObj };
  const sys = sysLoaded.system;
  const prefix = `${HOME}/`;

  const entries = () => Object.entries(snap)
    .filter(([p]) => p.startsWith(prefix))
    .map(([absPath, e]) => ({
      absPath,
      path: absPath.slice(prefix.length),
      dir: !!e.dir,
      link: e.link,
      size: e.dir ? 0 : (e.data?.length ?? 0),
      mtime: e.mtime ?? 0,
      data: e.dir ? null : (e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data ?? [])),
    }))
    .filter((e) => e.path)
    .sort((a, b) => a.path.localeCompare(b.path));

  const readBytes = (rel) => {
    const clean = normalizeRelPath(rel);
    const e = snap[`${HOME}/${clean}`];
    if (!e || e.dir) return null;
    return e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data ?? []);
  };
  const writeBytes = async (rel, bytes) => {
    const clean = normalizeRelPath(rel);
    const absPath = `${HOME}/${clean}`;
    const nowSec = Math.floor(Date.now() / 1000);
    const parts = clean.split('/');
    parts.pop();
    let cur = HOME;
    if (!snap[HOME]) snap[HOME] = { dir: true, mode: 0o40755, mtime: nowSec };
    for (const p of parts) { cur = `${cur}/${p}`; if (!snap[cur]) snap[cur] = { dir: true, mode: 0o40755, mtime: nowSec }; }
    snap[absPath] = { dir: false, mode: 0o100644, mtime: nowSec, data: new Uint8Array(bytes) };
    await saveContainer(bundleId, persistable(snap, HOME) ?? {});
    return { path: clean, absPath, size: bytes.length };
  };

  const readPrefs = (name) => {
    if (name === '@AppStorage') {
      return Object.entries(kv).map(([key, value]) => ({ key, type: 'string', value: String(value) })).sort((a, b) => a.key.localeCompare(b.key));
    }
    const bytes = readBytes(`Library/Preferences/${name}.plist`);
    if (!bytes?.length) return [];
    return dictToEntries(parsePlist(bytes));
  };

  const prefDomains = () => {
    const names = new Set([bundleId]);
    for (const e of entries()) {
      const m = /^Library\/Preferences\/(.+)\.plist$/i.exec(e.path);
      if (m && !e.dir) names.add(m[1]);
    }
    if (Object.keys(kv).length > 0) names.add('@AppStorage');
    return [...names].sort((a, b) => (a === bundleId ? -1 : b === bundleId ? 1 : a === '@AppStorage' ? -1 : b === '@AppStorage' ? 1 : a.localeCompare(b)));
  };

  const listDbs = () => entries()
    .filter((e) => !e.dir && e.link === undefined && !DB_SIDECAR_SUFFIXES.some((s) => e.path.endsWith(s)) && isSqliteBytes(e.data))
    .map((e) => ({ name: e.path, size: e.size, tables: [], offline: true }));

  const listFiles = () => entries()
    .filter((e) => !e.dir && e.link === undefined)
    .map((e) => ({
      path: e.path,
      name: e.path.slice(e.path.lastIndexOf('/') + 1),
      folder: e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '',
      size: e.size,
      mtime: e.mtime,
      kind: fileKind(e.path, e.data),
    }));

  switch (op) {
    case 'overview':
      return {
        appData: {
          bundleId,
          live: false,
          prefs: prefDomains().map((name) => {
            try { return { name, entries: readPrefs(name), isAppStorage: name === '@AppStorage' }; }
            catch (e) { return { name, error: String(e?.message ?? e), entries: [], isAppStorage: name === '@AppStorage' }; }
          }),
          databases: listDbs(),
          keychain: parseKeychainItems(sys.keychain),
          files: listFiles(),
        },
      };
    case 'prefs': {
      const name = String(payload.name ?? bundleId);
      return { appData: { name, entries: readPrefs(name), isAppStorage: name === '@AppStorage' } };
    }
    case 'edit-prefs': {
      const name = String(payload.name ?? bundleId);
      const list = Array.isArray(payload.changes) ? payload.changes : [payload.changes];
      if (name === '@AppStorage') {
        for (const ch of list) {
          if (ch.clear) { for (const k of Object.keys(kv)) delete kv[k]; continue; }
          const key = String(ch.key ?? '');
          if (!key) fail('The key cannot be empty');
          if (ch.remove) delete kv[key];
          else kv[key] = String(ch.value ?? '');
        }
        await saveKV(bundleId, kv);
        return { appData: { committed: true, name, entries: readPrefs(name) } };
      }
      const rel = `Library/Preferences/${name}.plist`;
      const existing = readBytes(rel);
      const dict = existing?.length ? { ...parsePlist(existing) } : {};
      for (const ch of list) {
        if (ch.clear) { for (const k of Object.keys(dict)) delete dict[k]; continue; }
        const key = String(ch.key ?? '');
        if (!key) fail('The key cannot be empty');
        if (ch.remove) delete dict[key];
        else dict[key] = coercePrefValue(ch.type, ch.value);
      }
      await writeBytes(rel, serializeXmlPlist(dict));
      return { appData: { committed: true, name, entries: readPrefs(name) } };
    }
    case 'rows':
    case 'sql':
    case 'edit-row':
      fail('Start the app to query or edit SQLite databases in runtime.');
      break;
    case 'keychain':
      return { appData: { items: parseKeychainItems(sys.keychain) } };
    case 'edit-keychain': {
      const change = payload.change ?? {};
      const action = String(change.action ?? '');
      const secClass = ['genp', 'inet', 'keys', 'cert'].includes(change.secClass) ? change.secClass : 'genp';
      let items = [];
      if (sys.keychain?.length) {
        try { const p = parsePlist(sys.keychain); if (Array.isArray(p)) items = p; } catch { items = []; }
      }
      const encodeSecret = (ch) => (ch.isBinary ? hexToBytes(ch.value ?? '') : utf8Enc.encode(String(ch.value ?? '')));
      const match = (it, ch) => {
        if (String(it?.class ?? 'genp') !== secClass) return false;
        if (secClass === 'genp') return String(it?.svce ?? '') === String(ch.service ?? '') && String(it?.acct ?? '') === String(ch.account ?? '');
        if (secClass === 'inet') return String(it?.srvr ?? '') === String(ch.server ?? '') && String(it?.acct ?? '') === String(ch.account ?? '');
        return false;
      };
      if (action === 'add') {
        if (items.some((it) => match(it, change))) fail('Duplicate Keychain item already exists');
        const now = new Date();
        items.push({
          class: secClass,
          acct: String(change.account ?? ''),
          ...(secClass === 'genp' ? { svce: String(change.service ?? '') } : { srvr: String(change.server ?? ''), port: Number(change.port || 0), path: String(change.path ?? '') }),
          ...(change.label ? { labl: String(change.label) } : {}),
          agrp: String(change.accessGroup || bundleId),
          pdmn: 'ak',
          sync: 0,
          cdat: now,
          mdat: now,
          v_Data: encodeSecret(change),
        });
      } else if (action === 'update') {
        const idx = Number.isInteger(change.index) && items[change.index] ? change.index : items.findIndex((it) => match(it, change));
        if (idx < 0) fail('Keychain item not found');
        items[idx] = { ...items[idx], v_Data: encodeSecret(change), mdat: new Date(), ...(change.label !== undefined ? { labl: String(change.label) } : {}) };
      } else if (action === 'delete') {
        const idx = Number.isInteger(change.index) && items[change.index] ? change.index : items.findIndex((it) => match(it, change));
        if (idx < 0) fail('Keychain item not found');
        items.splice(idx, 1);
      } else {
        fail(`Unknown keychain action: ${action}`);
      }
      sys.keychain = serializeXmlPlist(items);
      await saveSystem(bundleId, sys);
      return { appData: { ok: true, items: parseKeychainItems(sys.keychain) } };
    }
    case 'files':
      return { appData: { files: listFiles() } };
    case 'read-file': {
      const clean = normalizeRelPath(payload.path);
      const bytes = readBytes(clean);
      if (bytes === null) fail(`File not found: ${clean}`);
      const kind = fileKind(clean, bytes);
      const res = { path: clean, name: clean.slice(clean.lastIndexOf('/') + 1), size: bytes.length, kind, editable: false, truncated: false };
      if (kind === 'plist' && isBinaryPlistBytes(bytes)) {
        res.isBinaryPlist = true;
        try {
          const parsed = parsePlist(bytes);
          res.plistXml = utf8Dec.decode(serializeXmlPlist(parsed));
          res.plistJson = JSON.stringify(parsed, (_k, v) => (v instanceof Uint8Array ? `<${v.length} bytes: ${bytesToHex(v, 32)}>` : v instanceof Date ? v.toISOString() : typeof v === 'bigint' ? v.toString() : v), 2);
          res.editable = true;
        } catch (e) { res.plistError = e.message; }
        res.hex = bytesToHex(bytes, MAX_HEX_PREVIEW_BYTES);
        return { appData: res };
      }
      if (kind === 'text' || kind === 'json' || kind === 'plist') {
        res.truncated = bytes.length > MAX_TEXT_EDIT_BYTES;
        res.text = utf8Dec.decode(res.truncated ? bytes.subarray(0, MAX_TEXT_EDIT_BYTES) : bytes);
        res.editable = !res.truncated;
        return { appData: res };
      }
      res.hex = bytesToHex(bytes, MAX_HEX_PREVIEW_BYTES);
      res.truncated = bytes.length > MAX_HEX_PREVIEW_BYTES;
      return { appData: res };
    }
    case 'write-file': {
      const bytes = typeof payload.base64 === 'string' ? base64ToBytes(payload.base64) : utf8Enc.encode(String(payload.text ?? ''));
      return { appData: await writeBytes(payload.path, bytes) };
    }
    case 'delete-file': {
      const clean = normalizeRelPath(payload.path);
      const absPath = `${HOME}/${clean}`;
      if (!snap[absPath]) fail(`File not found: ${clean}`);
      delete snap[absPath];
      await saveContainer(bundleId, persistable(snap, HOME) ?? {});
      return { appData: { deleted: true, path: clean } };
    }
    case 'download-file': {
      const clean = normalizeRelPath(payload.path);
      const bytes = readBytes(clean);
      if (bytes === null) fail(`File not found: ${clean}`);
      return { appData: { path: clean, name: clean.slice(clean.lastIndexOf('/') + 1), bytes: new Uint8Array(bytes) } };
    }
    default:
      fail(`Unknown appStorage op: ${op}`);
  }
}
