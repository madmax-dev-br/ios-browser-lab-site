// Reset lab settings (Controls › Configuration): removes the lab's stored settings and preferences from this browser so the page starts with the current defaults
// (devices.mjs DEFAULT_SETTINGS and the defaults of the other switches). A user whose earlier choices are stored would otherwise keep them when a default changes.
// It removes only the keys below. What the user installed, wrote or the apps stored is kept: installed apps (IndexedDB ios-lab-installed), app containers, UserDefaults
// and AppStorage (container-store.mjs), the apps' own localStorage (host-services.mjs scopedLocalStorage), the per-app permission choices, endpoint mocks and blocked
// calls (and their large bodies in IndexedDB), the extensions, and the Cache API (system image, translation caches). Options in the page address (?engine-query=…)
// are not stored and still apply after the reload. Pure functions over a Storage-like object, testable without a DOM.

/** The stored settings and preferences, by key (localStorage). */
export const SETTINGS_KEYS = Object.freeze([
  ['iosweb-lab', 'device, network, execution, rendering, errors and developer settings, and Redirect hosts (Controls)'],   // app.mjs SETTINGS_KEY
  ['iosweb-keepworker', 'Keep the engine Worker between Runs'],   // app.mjs KEEPWORKER_KEY
  ['iosweb-coi-sw', 'Cross-origin isolation (the coi-sw.js Service Worker is unregistered too)'],   // app.mjs COI_KEY
  ['iosweb-theme', 'page theme (light or dark)'],   // index.html, about.html, plugins.html
  ['iosweb-device-zoom', 'device zoom'],   // lib/device-zoom.js KEY
  ['iosweb-tool-dock-height-v1', 'bottom dock height'],   // lib/tool-dock.js HEIGHT_KEY
  ['iosweb.plugin-power.v1', 'extension power level'],   // plugins/plugin-power.mjs POWER_STORAGE_KEY
]);

/** What a reset keeps, as said in the confirmation. */
export const KEPT = Object.freeze([
  'installed apps (the home screen)',
  'app containers: files, UserDefaults and AppStorage of each app',
  'permission choices per app',
  'endpoint mocks and blocked calls per app',
  'your extensions',
  'the downloaded system image and the translation caches (Clear caches in Execution removes those)',
]);

/** Set before the reload, read once after it: the trace says what was reset. sessionStorage: this tab only. */
export const RESET_NOTE_KEY = 'iosweb-settings-reset-note';

/** Removes the stored settings; returns the keys that were present (and so removed). Never throws: storage that cannot be read removes nothing. */
export function resetStoredSettings(storage = globalThis.localStorage) {
  const removed = [];
  for (const [key] of SETTINGS_KEYS) {
    try { if (storage && storage.getItem(key) != null) { storage.removeItem(key); removed.push(key); } } catch { /* storage unavailable: nothing stored to remove */ }
  }
  return removed;
}

/** The trace line after the reload, from the note left before it. */
export function resetTraceLine(note) {
  const removed = Array.isArray(note?.removed) ? note.removed : [];
  const names = SETTINGS_KEYS.filter(([key]) => removed.includes(key)).map(([, what]) => what);
  return `Lab settings reset to the defaults by you: ${names.length ? `removed the stored ${names.join('; ')}` : 'nothing was stored, the defaults were already in effect'}${note?.coiUnregistered ? '; the Cross-origin isolation Service Worker was unregistered' : ''}. Kept: installed apps, app containers, permission choices, endpoint mocks and blocked calls, extensions, caches.`;
}
