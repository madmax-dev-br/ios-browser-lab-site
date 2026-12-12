// Saved virtual device profiles and per-instance storage naming (multi-device support).
// The Android lab's src/device-fleet.js, adapted to the iOS lab's settings (devices.mjs) and storage keys (see ORIGIN.md). Pure and DOM-free; no process.*.
import { DEFAULT_SETTINGS, sanitizeSettings } from '../devices.mjs?b=66ef716e15b9eac8adf8576e8c30842ab3ee1f56';

export const DEFAULT_PROFILE_ID = 'default';
export const DEVICES_STORAGE_KEY = 'iosweb-devices-v1';
export const MAX_SAVED_PROFILES = 32;
/** The "Compact" memory budget of a new device: the engine's address-space setting (Controls › Execution › Memory › Address space), in MiB. 0 is Dynamic (the default). */
export const COMPACT_MEMORY_MIB = 512;
export const DYNAMIC_MEMORY_MIB = 0;

const DEFAULT_KEY = 'iosweb-lab';   // the Default device's settings: the key the page has always used, so a single-device page reads and writes what it did before
const clone = value => structuredClone(value);
const cleanName = raw => String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 48);
const defaultDeviceSettings = () => sanitizeSettings(DEFAULT_SETTINGS);

function readDefaultFromStorage(storage) {
  try {
    const text = storage?.getItem?.(DEFAULT_KEY);
    return text ? sanitizeSettings(JSON.parse(text)) : defaultDeviceSettings();
  } catch { return defaultDeviceSettings(); }
}

function writeDefaultToStorage(storage, settings) {
  try { storage?.setItem?.(DEFAULT_KEY, JSON.stringify(settings)); return true; }
  catch { return false; }
}

function generateId(existingIds) {
  for (let i = 0; i < 64; i++) {
    const candidate = `dev-${Math.random().toString(36).slice(2, 8)}`;
    if (!existingIds.has(candidate) && candidate.length >= 6) return candidate;
  }
  let n = 1;
  while (existingIds.has(`dev-${n}`)) n++;
  return `dev-${n}`;
}

/** The suffix a running device instance adds to the page's per-app storage keys. Empty for the primary Default device, so its existing data is the same as before. */
export function storageSuffixForInstance(profileId = DEFAULT_PROFILE_ID, slotIndex = 1) {
  const safeId = String(profileId || DEFAULT_PROFILE_ID).replace(/[^a-zA-Z0-9_-]/g, '-');
  const slot = Math.max(1, Math.floor(Number(slotIndex) || 1));
  if (safeId === DEFAULT_PROFILE_ID && slot === 1) return '';
  return slot === 1 ? `@${safeId}` : `@${safeId}-slot-${slot}`;
}

/** Display label for a spawned device instance (`Default`, `Default #2`, ...). */
export function instanceLabel(profileName, slotIndex = 1) {
  const name = cleanName(profileName) || 'Device';
  const slot = Math.max(1, Math.floor(Number(slotIndex) || 1));
  return slot <= 1 ? name : `${name} #${slot}`;
}

/** Lowest positive slot number not currently used by any active instance of `profileId`. */
export function nextSlotIndex(profileId, activeSessions = []) {
  const used = new Set();
  for (const session of activeSessions) {
    if (session?.profileId === profileId && Number.isInteger(session.slotIndex) && session.slotIndex >= 1) used.add(session.slotIndex);
  }
  let slot = 1;
  while (used.has(slot)) slot++;
  return slot;
}

/** How a stage of `width` x `height` is cut into `count` equal cells: the column count that leaves each device the largest scale. -> { columns, rows } */
export function gridShape(count, width, height, { aspect = 402 / 874, barHeight = 34, gap = 12 } = {}) {
  const n = Math.max(1, Math.floor(count)); let best = { columns: n, rows: 1, scale: 0 };
  for (let columns = 1; columns <= n; columns++) {
    const rows = Math.ceil(n / columns), cellW = (width - gap * (columns + 1)) / columns, cellH = (height - gap * (rows + 1)) / rows - barHeight;
    const scale = Math.min(cellW, cellH * aspect);
    if (scale > best.scale) best = { columns, rows, scale };
  }
  return { columns: best.columns, rows: best.rows };
}

/** Persistent store of saved device profiles (`Default` + user profiles). */
export function createFleetStore({ storage = globalThis.localStorage } = {}) {
  const loadCustom = () => {
    try {
      const raw = JSON.parse(storage?.getItem?.(DEVICES_STORAGE_KEY) ?? 'null');
      const items = Array.isArray(raw?.profiles) ? raw.profiles : [];
      const seen = new Set([DEFAULT_PROFILE_ID]), out = [];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const id = String(item.id ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name: cleanName(item.name) || 'Device', builtIn: false, createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now(), settings: sanitizeSettings(item.settings ?? {}) });
        if (out.length >= MAX_SAVED_PROFILES - 1) break;
      }
      return out;
    } catch { return []; }
  };

  let customProfiles = loadCustom();
  const saveCustom = () => {
    try {
      storage?.setItem?.(DEVICES_STORAGE_KEY, JSON.stringify({
        version: 1,
        profiles: customProfiles.map(({ id, name, createdAt, settings }) => ({ id, name, createdAt, settings })),
      }));
      return true;
    } catch { return false; }
  };

  const defaultProfile = () => ({
    id: DEFAULT_PROFILE_ID,
    name: 'Default',
    builtIn: true,
    createdAt: 0,
    settings: readDefaultFromStorage(storage),
  });

  const list = () => [
    defaultProfile(),
    ...customProfiles.map(p => ({ ...p, settings: clone(p.settings) })),
  ];

  const get = id => {
    if (!id || id === DEFAULT_PROFILE_ID) return defaultProfile();
    const found = customProfiles.find(p => p.id === id);
    return found ? { ...found, settings: clone(found.settings) } : defaultProfile();
  };

  const has = id => id === DEFAULT_PROFILE_ID || customProfiles.some(p => p.id === id);

  /** `screen` is a device id of devices.mjs, `dark` the appearance, `memoryMiB` the engine's address-space setting (0: dynamic). */
  const create = ({ name, settings = null, screen = null, orientation = null, dark = null, memoryMiB = null } = {}) => {
    if (customProfiles.length >= MAX_SAVED_PROFILES - 1) throw new Error(`At most ${MAX_SAVED_PROFILES} saved devices can be stored.`);
    const clean = cleanName(name) || `Device ${customProfiles.length + 2}`;
    const base = settings ? sanitizeSettings(settings) : defaultDeviceSettings();
    const patched = sanitizeSettings({
      ...base,
      ...(screen ? { device: screen } : {}),
      ...(orientation ? { orientation } : {}),
      ...(typeof dark === 'boolean' ? { dark } : {}),
      ...(Number.isFinite(memoryMiB) ? { memoryMiB } : {}),
    });
    const ids = new Set([DEFAULT_PROFILE_ID, ...customProfiles.map(p => p.id)]);
    const profile = { id: generateId(ids), name: clean, builtIn: false, createdAt: Date.now(), settings: patched };
    customProfiles.push(profile);
    saveCustom();
    return { ...profile, settings: clone(profile.settings) };
  };

  const duplicate = (id, name = null) => {
    const source = get(id);
    const chosen = cleanName(name) || `${source.name} copy`.slice(0, 48);
    return create({ name: chosen, settings: source.settings });
  };

  const rename = (id, name) => {
    if (id === DEFAULT_PROFILE_ID) throw new Error('The Default device profile cannot be renamed.');
    const found = customProfiles.find(p => p.id === id);
    if (!found) throw new Error('Saved device not found.');
    const clean = cleanName(name);
    if (!clean) throw new Error('Device name cannot be empty.');
    found.name = clean;
    saveCustom();
    return { ...found, settings: clone(found.settings) };
  };

  const remove = id => {
    if (id === DEFAULT_PROFILE_ID) throw new Error('The Default device profile cannot be deleted.');
    const at = customProfiles.findIndex(p => p.id === id);
    if (at < 0) return false;
    customProfiles.splice(at, 1);
    saveCustom();
    return true;
  };

  const saveSettings = (id, settings) => {
    const clean = sanitizeSettings(settings);
    if (!id || id === DEFAULT_PROFILE_ID) return writeDefaultToStorage(storage, clean);
    const found = customProfiles.find(p => p.id === id);
    if (!found) return false;
    found.settings = clean;
    return saveCustom();
  };

  return { list, get, has, create, duplicate, rename, remove, saveSettings };
}
