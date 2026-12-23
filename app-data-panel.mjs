// "App data" visual explorer & live runtime editor for iOS Browser Lab (Controls › Files and data › App data).
// Modeled directly after APK Browser Lab's app-data-panel.js and opened in a full-size lab-modal (lib/lab-modal.js)
// with 4 iOS-native tabs:
//   1. Preferences — NSUserDefaults domains (standardUserDefaults + suites) & SwiftUI @AppStorage, typed table
//                    (string, int, float, boolean, date, data, json) edited live in runtime with notifications.
//   2. SQLite      — Every SQLite 3 database in the container (CoreData, SwiftData, GRDB, FMDB, custom .db/.sqlite),
//                    table sidebar with row counts, paginated grid with double-click in-place cell editing, inline
//                    Add row form, Delete row, and live SQL console over guest libsqlite3.dylib.
//   3. Keychain    — Security.framework items (Generic & Internet Passwords editable live via SecItem*; Keys/Certs).
//   4. Files       — Live sandbox explorer (Documents, Library, tmp) with inline text/JSON/plist editor, hex viewer,
//                    New file, Upload file, Replace, Download, Delete, and cross-tab jumps to SQLite / Preferences.

import { PREF_TYPES, runOfflineAppStorage } from './app-data-offline.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { parsePlist } from './ios/plist.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { createPlistViewer, plistToXml } from './plist-viewer.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';

export { PREF_TYPES };

const PAGE = 100;

export function formatBytes(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

/** A cell value for display: null, numbers, 64-bit integers ({ long }), blobs ({ blob: size, hex }) and text. */
export function cellText(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object' && value.long !== undefined) return String(value.long);
  if (typeof value === 'object' && value.blob !== undefined) {
    return `BLOB ${value.blob} B${value.hex ? ` · ${value.hex}${value.blob > 64 ? '…' : ''}` : ''}`;
  }
  return String(value);
}

/** Parses user-typed cell text into a SQLite bind value ("NULL" -> null, numeric columns -> number/{ long }, else text). */
export function cellValue(textValue, columnType = '') {
  if (textValue === 'NULL') return null;
  if (/INT|REAL|FLOA|DOUB|NUM|DEC/i.test(columnType) && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(textValue.trim())) {
    const n = Number(textValue);
    return Number.isSafeInteger(n) || !Number.isInteger(n) ? n : { long: textValue.trim() };
  }
  return textValue;
}

function formatHexDump(hexStr, totalBytes = 0) {
  if (!hexStr) return '(empty file)';
  const lines = [];
  const bytes = [];
  for (let i = 0; i + 1 < hexStr.length; i += 2) bytes.push(parseInt(hexStr.slice(i, i + 2), 16));
  for (let off = 0; off < bytes.length; off += 16) {
    const slice = bytes.slice(off, off + 16);
    const hexPart = slice.map((b, i) => `${b.toString(16).padStart(2, '0')}${i === 7 ? ' ' : ''}`).join(' ').padEnd(49, ' ');
    const asciiPart = slice.map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${off.toString(16).padStart(6, '0')}  ${hexPart}  |${asciiPart}|`);
  }
  if (totalBytes > bytes.length) lines.push(`… (${formatBytes(totalBytes)} total; showing first ${formatBytes(bytes.length)})`);
  return lines.join('\n');
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(bin);
}

export function createAppDataPanel({
  $,
  doc = globalThis.document,
  modals,
  getApp = () => null,
  getBundle = () => null,
  getEngine = () => null,
  isRunning = () => false,
  isExtraDevice = () => false,
  onTrace = () => {},
} = {}) {
  const askUser = (message) => (modals?.ask
    ? modals.ask({ title: 'Delete?', message, confirmLabel: 'Delete', danger: true })
    : Promise.resolve(globalThis.confirm?.(message) ?? false));

  const note = $('appdata-note');
  const summary = $('appdata-summary');
  const openButton = $('appdata-open');
  const usageEl = $('app-data-usage');

  let overview = null;
  let loading = null;
  let view = null;
  let lastTab = 'prefs';

  const el = (tag, props = {}, ...children) => {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') { if (value) node.className = value; }
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  };

  const countText = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const setNote = (text) => { if (note) note.textContent = text; };

  const currentBundleId = () => {
    const info = getApp?.();
    if (!info || info.notAnApp) return null;
    return info.bundleId ?? null;
  };

  /** Sends an App Storage RPC to the live Worker when running, or runs directly over IndexedDB when stopped. */
  async function ask(payload) {
    const bundleId = currentBundleId();
    if (!bundleId) throw new Error('Open an app first.');
    const engine = getEngine?.();
    if (isRunning?.() && engine?.appStorage) {
      const res = await engine.appStorage({ ...payload, bundleId });
      if (res && res.appData !== undefined) return res.appData;
    }
    if (isExtraDevice?.()) {
      throw new Error('Start the app on this extra device to inspect its runtime container (extra devices do not persist data in IndexedDB).');
    }
    const off = await runOfflineAppStorage(bundleId, payload);
    return off.appData;
  }

  function updateSummaryChrome(ov) {
    if (!ov) {
      if (summary) summary.textContent = '—';
      setNote('Open an app to inspect and edit its UserDefaults, SQLite databases, Keychain and files.');
      if (openButton) openButton.disabled = true;
      return;
    }
    const prefCount = ov.prefs?.length ?? 0;
    const prefKeys = (ov.prefs ?? []).reduce((a, p) => a + (p.entries?.length ?? 0), 0);
    const dbCount = ov.databases?.length ?? 0;
    const kcCount = ov.keychain?.length ?? 0;
    const fileCount = ov.files?.length ?? 0;
    const parts = [];
    if (prefKeys || prefCount) parts.push(`${prefKeys} pref${prefKeys === 1 ? '' : 's'}`);
    if (dbCount) parts.push(`${dbCount} db${dbCount === 1 ? '' : 's'}`);
    if (kcCount) parts.push(`${kcCount} keychain`);
    if (fileCount) parts.push(`${fileCount} file${fileCount === 1 ? '' : 's'}`);
    if (summary) summary.textContent = parts.length ? parts.slice(0, 2).join(' · ') : 'empty';
    setNote(
      prefKeys || dbCount || kcCount || fileCount
        ? `${countText(prefCount, 'preference domain', 'preference domains')} (${countText(prefKeys, 'key', 'keys')}), ${countText(dbCount, 'SQLite database', 'SQLite databases')}, ${countText(kcCount, 'Keychain item', 'Keychain items')} and ${countText(fileCount, 'file', 'files')}.`
        : 'The app has not stored any Preferences, SQLite databases, Keychain items or files yet.',
    );
    if (usageEl) {
      const totalBytes = (ov.files ?? []).reduce((a, f) => a + (f.size ?? 0), 0);
      usageEl.textContent = fileCount || prefKeys || kcCount
        ? `App data: ${countText(fileCount, 'file', 'files')} (${formatBytes(totalBytes)}), ${countText(prefKeys, 'pref key', 'pref keys')}, ${countText(kcCount, 'Keychain item', 'Keychain items')}${ov.live ? ' · live' : ''}.`
        : 'App data: empty.';
    }
  }

  async function refresh() {
    const bundleId = currentBundleId();
    if (!bundleId) {
      overview = null;
      updateSummaryChrome(null);
      return null;
    }
    if (openButton) openButton.disabled = false;
    return loading ??= (async () => {
      try {
        overview = await ask({ op: 'overview' });
        updateSummaryChrome(overview);
        view?.update(overview);
        return overview;
      } catch (error) {
        setNote(String(error?.message ?? error));
        return null;
      } finally {
        loading = null;
      }
    })();
  }

  openButton?.addEventListener('click', () => open());

  // ---- Modal browser: 4 iOS tabs (Preferences, SQLite, Keychain, Files) --------------------------------------------

  const TABS = [
    {
      id: 'prefs',
      label: 'Preferences',
      count: (o) => (o.prefs ?? []).length,
      items: (o) => o.prefs ?? [],
      describe: (item) => item.error ?? `${countText(item.entries.length, 'key', 'keys')}${item.isAppStorage ? ' · SwiftUI' : ''}`,
      hasItemChips: true,
      render: (name, pane) => renderPrefs(name, pane),
    },
    {
      id: 'sqlite',
      label: 'SQLite',
      count: (o) => (o.databases ?? []).length,
      items: (o) => o.databases ?? [],
      describe: (item) => item.error ?? (item.offline
        ? `${formatBytes(item.size)} · start app to query`
        : `${countText(item.tables.filter((t) => t.type === 'table').length, 'table', 'tables')}${item.size !== null && item.size !== undefined ? ` · ${formatBytes(item.size)}` : ''}`),
      hasItemChips: true,
      render: (name, pane) => renderDatabase(name, pane),
    },
    {
      id: 'keychain',
      label: 'Keychain',
      count: (o) => (o.keychain ?? []).length,
      items: (o) => o.keychain ?? [],
      hasItemChips: false,
      render: (_name, pane) => renderKeychain(pane),
    },
    {
      id: 'files',
      label: 'Files',
      count: (o) => (o.files ?? []).length,
      items: (o) => o.files ?? [],
      hasItemChips: false,
      render: (name, pane) => renderFiles(name, pane),
    },
  ];

  /** Opens the App Data modal ({ tab: 'prefs' | 'sqlite' | 'keychain' | 'files', name }). */
  async function open({ tab = lastTab, name = null } = {}) {
    if (!currentBundleId()) return null;
    if (view) { view.select(tab, name); return view.modal; }
    const serial = Math.random().toString(36).slice(2, 8);
    const tablist = el('div', { class: 'appdata-tabs', role: 'tablist', 'aria-label': 'App data' });
    const modePill = el('span', { class: 'cp-badge appdata-mode-pill', text: isRunning?.() ? 'live runtime' : 'persisted' });
    const refreshAll = el('button', { type: 'button', class: 'cp-button appdata-refresh', text: 'Refresh', onclick: () => refresh() });
    const panels = {};
    const buttons = {};
    const chosen = {};

    for (const t of TABS) {
      buttons[t.id] = el('button', {
        type: 'button',
        role: 'tab',
        id: `appdata-tab-${t.id}-${serial}`,
        'aria-controls': `appdata-panel-${t.id}-${serial}`,
        class: 'appdata-tab',
        onclick: () => select(t.id),
      });
      const filesBar = t.hasItemChips
        ? el('div', { class: 'appdata-files', role: 'group', 'aria-label': t.id === 'prefs' ? 'Preference domains' : 'SQLite databases' })
        : null;
      const pane = el('div', { class: 'appdata-pane' });
      panels[t.id] = {
        root: el('section', {
          role: 'tabpanel',
          id: `appdata-panel-${t.id}-${serial}`,
          'aria-labelledby': `appdata-tab-${t.id}-${serial}`,
          class: 'appdata-panel',
          tabindex: '0',
        }, filesBar, pane),
        files: filesBar,
        pane,
      };
      tablist.append(buttons[t.id]);
    }

    tablist.addEventListener('keydown', (event) => {
      const ids = TABS.map((t) => t.id);
      const at = ids.indexOf(lastTab);
      const next = event.key === 'ArrowRight' ? ids[(at + 1) % ids.length]
        : event.key === 'ArrowLeft' ? ids[(at + ids.length - 1) % ids.length]
          : event.key === 'Home' ? ids[0]
            : event.key === 'End' ? ids.at(-1)
              : null;
      if (!next) return;
      event.preventDefault();
      select(next);
      buttons[next].focus();
    });

    const body = el(
      'div',
      { class: 'appdata-modal appdata-browser' },
      el('div', { class: 'appdata-tabbar' }, tablist, modePill, refreshAll),
      ...TABS.map((t) => panels[t.id].root),
    );
    const modal = modals.open({
      title: `App data — ${currentBundleId() ?? ''}`,
      size: 'full',
      content: body,
      label: 'App data',
      onClose: () => { view = null; },
    });

    function paintTabBar() {
      modePill.textContent = overview ? (overview.live ? 'live runtime' : 'persisted (stopped)') : (isRunning?.() ? 'live runtime' : 'persisted');
      modePill.dataset.live = overview?.live ? 'true' : 'false';
      for (const t of TABS) {
        buttons[t.id].textContent = `${t.label} (${overview ? t.count(overview) : '…'})`;
      }
    }

    function paintChips(t) {
      const items = overview ? t.items(overview) : [];
      const panel = panels[t.id];
      if (!t.hasItemChips || !panel.files) return items;
      const chips = items.map((item) => el(
        'button',
        {
          type: 'button',
          class: 'appdata-file',
          'aria-pressed': String(chosen[t.id] === item.name),
          onclick: () => show(t, item.name),
        },
        el('strong', { text: item.name }),
        el('small', { text: t.describe(item) }),
      ));
      if (t.id === 'prefs') {
        const addSuiteBtn = el('button', {
          type: 'button',
          class: 'cp-button appdata-suite-add',
          text: '+ New suite',
          onclick: () => {
            const existingForm = panel.files.querySelector('.appdata-inline-prompt');
            if (existingForm) { existingForm.remove(); return; }
            const inp = el('input', { type: 'text', placeholder: 'group.example.suite', spellcheck: 'false', 'aria-label': 'Suite name' });
            const okBtn = el('button', {
              type: 'button',
              class: 'cp-button primary',
              text: 'Open',
              onclick: () => {
                const s = inp.value.trim();
                if (!s || /[/\0]/.test(s)) return;
                if (overview && !overview.prefs.some((p) => p.name === s)) {
                  overview.prefs.push({ name: s, entries: [], isAppStorage: false });
                }
                form.remove();
                paintTabBar();
                paintChips(t);
                show(t, s);
              },
            });
            const form = el('span', { class: 'appdata-inline-prompt' }, inp, okBtn);
            inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); okBtn.click(); } else if (ev.key === 'Escape') { ev.stopPropagation(); form.remove(); } });
            panel.files.append(form);
            inp.focus();
          },
        });
        chips.push(addSuiteBtn);
      }
      panel.files.replaceChildren(...chips);
      if (!items.length) {
        panel.pane.replaceChildren(el('p', {
          class: 'cp-note',
          text: overview
            ? (t.id === 'prefs'
              ? 'No preference domains found yet.'
              : 'The app has not created any SQLite databases yet (CoreData, SwiftData, .sqlite, .db files appear automatically).')
            : 'Loading…',
        }));
      }
      return items;
    }

    function show(t, itemName) {
      chosen[t.id] = itemName;
      if (panels[t.id].files) {
        for (const button of panels[t.id].files.querySelectorAll('.appdata-file')) {
          button.setAttribute('aria-pressed', String(button.querySelector('strong')?.textContent === itemName));
        }
      }
      t.render(itemName, panels[t.id].pane);
    }

    function select(id, itemName = null) {
      lastTab = id;
      paintTabBar();
      for (const t of TABS) {
        const on = t.id === id;
        buttons[t.id].setAttribute('aria-selected', String(on));
        buttons[t.id].tabIndex = on ? 0 : -1;
        panels[t.id].root.hidden = !on;
      }
      const t = TABS.find((item) => item.id === id) ?? TABS[0];
      const items = paintChips(t);
      if (!t.hasItemChips) {
        if (itemName || !panels[id].pane.childElementCount || overview) show(t, itemName ?? chosen[id] ?? null);
        return;
      }
      const wanted = itemName ?? chosen[id] ?? items[0]?.name ?? null;
      if (wanted && items.some((item) => item.name === wanted) && (itemName || chosen[id] !== wanted || !panels[id].pane.childElementCount)) {
        show(t, wanted);
      }
    }

    view = {
      modal,
      select,
      update() {
        paintTabBar();
        for (const t of TABS) {
          const items = paintChips(t);
          if (t.hasItemChips && chosen[t.id] && !items.some((item) => item.name === chosen[t.id])) chosen[t.id] = null;
        }
        select(lastTab);
      },
    };

    select(tab, name);
    await refresh();
    return modal;
  }

  // ---- Tab 1: Preferences (NSUserDefaults + @AppStorage) -----------------------------------------------------------

  async function renderPrefs(name, container) {
    const status = el('p', { class: 'appdata-status', role: 'status', 'aria-live': 'polite' });
    const body = el('div', { class: 'appdata-modal' });
    const table = el('table', { class: 'appdata-table appdata-prefs-table' });
    const isAppStorage = name === '@AppStorage';
    container.replaceChildren(body);

    const allowedTypes = isAppStorage ? ['string'] : PREF_TYPES;
    const typeSelect = (value) => el(
      'select',
      { 'aria-label': 'Type', disabled: isAppStorage },
      ...allowedTypes.map((type) => el('option', { value: type, text: type, selected: type === value })),
    );
    const valueInput = (type, value) => {
      if (type === 'boolean') {
        return el(
          'select',
          { 'aria-label': 'Value' },
          el('option', { value: 'true', text: 'true', selected: value === true }),
          el('option', { value: 'false', text: 'false', selected: value === false }),
        );
      }
      if (type === 'json') {
        return el('textarea', { rows: 4, 'aria-label': 'JSON value', spellcheck: 'false', placeholder: '["a", "b"] or {"k": 1}' }, value === null || value === undefined ? '' : String(value));
      }
      const placeholder = type === 'date' ? '2026-01-01T00:00:00Z' : type === 'data' ? 'hex bytes (e.g. deadbeef)' : '';
      return Object.assign(el('input', { type: 'text', 'aria-label': 'Value', spellcheck: 'false', placeholder }), {
        value: value === null || value === undefined ? '' : String(value),
      });
    };
    const readValue = (type, input) => (type === 'boolean' ? input.value === 'true' : input.value);

    const apply = async (changes, doneMsg) => {
      status.textContent = 'Saving…';
      try {
        const result = await ask({ op: 'edit-prefs', name, changes });
        paint(result.entries);
        status.textContent = result.committed ? doneMsg : 'synchronize() returned false; check values.';
        onTrace(`app data: ${name} — ${doneMsg}`);
        await refresh();
      } catch (error) {
        status.textContent = String(error?.message ?? error);
      }
    };

    const paint = (entries) => {
      const rows = entries.map((entry) => {
        let type = allowedTypes.includes(entry.type) ? entry.type : 'string';
        const typeBox = typeSelect(type);
        const valueCell = el('td');
        let input = valueInput(type, entry.value);
        valueCell.append(input);
        typeBox.addEventListener('change', () => {
          type = typeBox.value;
          const next = valueInput(type, type === 'boolean' ? false : '');
          input.replaceWith(next);
          input = next;
        });
        const saveBtn = el('button', {
          type: 'button',
          class: 'cp-button',
          text: 'Save',
          onclick: () => apply([{ key: entry.key, type, value: readValue(type, input) }], `${entry.key} saved.`),
        });
        const delBtn = el('button', {
          type: 'button',
          class: 'cp-button danger',
          text: 'Delete',
          onclick: async () => {
            if (await askUser(`Delete preference key "${entry.key}" from ${name}?`)) {
              apply([{ key: entry.key, remove: true }], `${entry.key} deleted.`);
            }
          },
        });
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && input.tagName !== 'TEXTAREA') { ev.preventDefault(); saveBtn.click(); }
        });
        return el('tr', {}, el('th', { scope: 'row', text: entry.key }), el('td', {}, typeBox), valueCell, el('td', { class: 'appdata-actions' }, saveBtn, delBtn));
      });

      const newKey = el('input', { type: 'text', placeholder: 'new key', 'aria-label': 'New key', spellcheck: 'false' });
      let newType = 'string';
      const newTypeBox = typeSelect(newType);
      const newValueCell = el('td');
      let newInput = valueInput(newType, '');
      newValueCell.append(newInput);
      newTypeBox.addEventListener('change', () => {
        newType = newTypeBox.value;
        const next = valueInput(newType, newType === 'boolean' ? false : '');
        newInput.replaceWith(next);
        newInput = next;
      });
      const addBtn = el('button', {
        type: 'button',
        class: 'cp-button primary',
        text: 'Add',
        onclick: () => {
          const k = newKey.value.trim();
          if (!k) { status.textContent = 'Enter a key name.'; newKey.focus(); return; }
          apply([{ key: k, type: newType, value: readValue(newType, newInput) }], `${k} added.`);
        },
      });
      newKey.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addBtn.click(); } });
      newInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && newInput.tagName !== 'TEXTAREA') { ev.preventDefault(); addBtn.click(); } });

      table.replaceChildren(
        el('thead', {}, el('tr', {}, el('th', { text: 'Key' }), el('th', { text: 'Type' }), el('th', { text: 'Value' }), el('th', { text: '' }))),
        el('tbody', {}, ...rows, el('tr', { class: 'appdata-new' }, el('td', {}, newKey), el('td', {}, newTypeBox), newValueCell, el('td', { class: 'appdata-actions' }, addBtn))),
      );
    };

    const helperText = isAppStorage
      ? 'SwiftUI @AppStorage host key-value store. Edits apply immediately and persist across reloads.'
      : overview?.live
        ? 'Edits run directly through NSUserDefaults (setObject:forKey: / removeObjectForKey: + synchronize): KVO observers and NSUserDefaultsDidChangeNotification fire live in the running app.'
        : 'App is stopped: edits write directly to Library/Preferences/' + name + '.plist and load automatically on next launch.';

    body.append(el('p', { class: 'cp-note', text: helperText }), el('div', { class: 'appdata-grid' }, table), status);
    try {
      paint((await ask({ op: 'prefs', name })).entries);
    } catch (error) {
      status.textContent = String(error?.message ?? error);
    }
    return body;
  }

  // ---- Tab 2: SQLite (tables, inline cell editing, add/delete rows, SQL console) -----------------------------------

  async function renderDatabase(name, container) {
    const body = el('div', { class: 'appdata-modal appdata-db' });
    const dbMeta = overview?.databases?.find((d) => d.name === name);
    container.replaceChildren(body);

    if (dbMeta?.offline || !overview?.live) {
      const dlBtn = el('button', {
        type: 'button',
        class: 'cp-button',
        text: 'Download .sqlite',
        onclick: () => downloadContainerFile(name),
      });
      body.append(
        el('p', { class: 'cp-note', text: `${name} (${formatBytes(dbMeta?.size ?? 0)}) — Start the app to inspect tables, edit cells in place, and run SQL queries live through libsqlite3.` }),
        el('div', { class: 'appdata-pager' }, dlBtn),
      );
      return body;
    }

    const tables = el('ul', { class: 'appdata-tables', 'aria-label': 'Tables' });
    const grid = el('div', { class: 'appdata-grid' });
    const status = el('p', { class: 'appdata-status', role: 'status', 'aria-live': 'polite' });
    const pager = el('div', { class: 'appdata-pager' });
    const addRowHost = el('div', { class: 'appdata-add-row-host', hidden: true });
    const sqlBox = el('textarea', {
      rows: 4,
      spellcheck: 'false',
      'aria-label': 'SQL command',
      placeholder: 'SELECT * FROM table WHERE …   (Cmd/Ctrl+Enter to run)',
    });
    const sqlOut = el('div', { class: 'appdata-grid' });

    let current = null;
    let offset = 0;
    let info = [];

    const resultTable = (result, editable) => {
      const columns = result.columns;
      const head = el('tr', {}, ...columns.map((c) => el('th', { text: c })), editable ? el('th', { text: '' }) : null);
      const rows = result.rows.map((row) => {
        const tr = el('tr');
        row.forEach((value, i) => {
          const td = el('td', {
            text: cellText(value),
            class: value === null ? 'null' : null,
            title: typeof value === 'string' && value.length > 80 ? value : null,
          });
          const column = columns[i];
          const meta = current?.columns.find((c) => c.name === column);
          if (editable && column !== 'rowid' && !(value && typeof value === 'object' && value.blob !== undefined)) {
            td.addEventListener('dblclick', () => editCell(td, row, column, value, meta));
          }
          tr.append(td);
        });
        if (editable) {
          tr.append(el('td', { class: 'appdata-actions' }, el('button', { type: 'button', class: 'cp-button danger', text: 'Delete', onclick: () => removeRow(row) })));
        }
        return tr;
      });
      return el('table', { class: 'appdata-table' }, el('thead', {}, head), el('tbody', {}, ...rows));
    };

    const rowKey = (row) => (current.rowid
      ? { rowid: row[0] }
      : { key: Object.fromEntries(current.columns.filter((c) => c.primaryKey).map((c) => [c.name, row[(current.rowid ? 1 : 0) + current.columns.indexOf(c)]])) });

    function editCell(td, row, column, value, meta) {
      const origText = value === null ? 'NULL' : cellText(value);
      const input = Object.assign(el('input', { type: 'text', 'aria-label': `New value of ${column}`, spellcheck: 'false' }), { value: origText });
      td.replaceChildren(input);
      input.focus();
      input.select();
      let done = false;
      const finish = async (save) => {
        if (done) return;
        done = true;
        input.remove();
        td.textContent = cellText(value);
        if (!save || input.value === origText) return;
        status.textContent = 'Saving…';
        try {
          const result = await ask({
            op: 'edit-row',
            db: name,
            table: current.name,
            change: { ...rowKey(row), set: { [column]: cellValue(input.value, meta?.type ?? '') } },
          });
          status.textContent = `${result.changes} ${result.changes === 1 ? 'row' : 'rows'} changed.`;
          await showTable(current.name);
        } catch (error) {
          status.textContent = String(error?.message ?? error);
        }
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); finish(true); }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
      });
      input.addEventListener('blur', () => finish(false), { once: true });
    }

    async function removeRow(row) {
      if (!await askUser(`Delete this row from ${current.name}?`)) return;
      try {
        const result = await ask({ op: 'edit-row', db: name, table: current.name, change: { ...rowKey(row), remove: true } });
        status.textContent = `${result.changes} ${result.changes === 1 ? 'row' : 'rows'} deleted.`;
        await load();
        await showTable(current.name);
      } catch (error) {
        status.textContent = String(error?.message ?? error);
      }
    }

    function toggleAddRowForm() {
      if (!addRowHost.hidden) { addRowHost.hidden = true; addRowHost.replaceChildren(); return; }
      if (!current) return;
      const inputs = [];
      const formGrid = el('div', { class: 'appdata-add-row-grid' });
      for (const col of current.columns) {
        const autoPk = col.primaryKey && /INT/i.test(col.type);
        const inp = el('input', {
          type: 'text',
          spellcheck: 'false',
          placeholder: autoPk ? 'auto' : (col.notNull ? `${col.type || 'value'} (required)` : `${col.type || 'value'} (empty = default, NULL = null)`),
        });
        inputs.push({ col, inp });
        formGrid.append(el('label', { class: 'appdata-add-row-field' }, el('span', { text: `${col.name}${col.type ? ` (${col.type})` : ''}` }), inp));
      }
      const insertBtn = el('button', {
        type: 'button',
        class: 'cp-button primary',
        text: 'Insert row',
        onclick: async () => {
          const values = {};
          for (const { col, inp } of inputs) {
            if (inp.value !== '') values[col.name] = cellValue(inp.value, col.type);
          }
          try {
            const result = await ask({ op: 'edit-row', db: name, table: current.name, change: { insert: values } });
            status.textContent = `Row added${result.rowid !== undefined ? ` (rowid ${result.rowid})` : ''}.`;
            addRowHost.hidden = true;
            addRowHost.replaceChildren();
            await load();
            offset = Math.max(0, (current.rows ?? 1) - PAGE);
            await showTable(current.name);
          } catch (error) {
            status.textContent = String(error?.message ?? error);
          }
        },
      });
      const cancelBtn = el('button', { type: 'button', class: 'cp-button', text: 'Cancel', onclick: () => { addRowHost.hidden = true; addRowHost.replaceChildren(); } });
      addRowHost.replaceChildren(formGrid, el('div', { class: 'appdata-pager' }, insertBtn, cancelBtn));
      addRowHost.hidden = false;
      inputs[0]?.inp.focus();
    }

    async function showTable(table) {
      addRowHost.hidden = true;
      addRowHost.replaceChildren();
      try {
        const page = await ask({ op: 'rows', db: name, table, offset, limit: PAGE });
        current = page.table;
        for (const item of tables.querySelectorAll('button')) {
          item.setAttribute('aria-current', item.dataset.table === table ? 'true' : 'false');
        }
        grid.replaceChildren(resultTable(page, current.type === 'table'));
        const total = current.rows ?? 0;
        pager.replaceChildren(
          el('span', { text: `${total ? offset + 1 : 0}–${offset + page.rows.length} of ${total}` }),
          el('button', { type: 'button', class: 'cp-button', text: 'Previous', disabled: offset === 0, onclick: () => { offset = Math.max(0, offset - PAGE); showTable(table); } }),
          el('button', { type: 'button', class: 'cp-button', text: 'Next', disabled: !page.more && offset + page.rows.length >= total, onclick: () => { offset += PAGE; showTable(table); } }),
          current.type === 'table' ? el('button', { type: 'button', class: 'cp-button', text: '+ New row', onclick: toggleAddRowForm }) : null,
          el('button', { type: 'button', class: 'cp-button', text: 'Download', onclick: () => downloadContainerFile(name) }),
          el('small', { text: current.type === 'table' ? 'Double-click a cell to edit (Enter saves, Esc cancels; NULL is null).' : 'View: read-only.' }),
        );
      } catch (error) {
        status.textContent = String(error?.message ?? error);
      }
    }

    async function load() {
      const ov = await ask({ op: 'overview' });
      overview = ov;
      info = ov.databases.find((db) => db.name === name)?.tables ?? [];
      tables.replaceChildren(...info.map((t) => el(
        'li',
        {},
        el(
          'button',
          { type: 'button', 'data-table': t.name, onclick: () => { offset = 0; showTable(t.name); } },
          el('strong', { text: t.name }),
          el('small', { text: `${t.type === 'view' ? 'view · ' : ''}${t.rows ?? '?'} rows` }),
        ),
      )));
    }

    const runSql = async () => {
      status.textContent = 'Running…';
      try {
        const result = await ask({ op: 'sql', db: name, sql: sqlBox.value, limit: 200 });
        sqlOut.replaceChildren(result.kind === 'rows'
          ? resultTable(result, false)
          : el('p', { class: 'cp-note', text: result.changes === null ? 'Command executed.' : `${result.changes} row(s) changed.` }));
        status.textContent = result.kind === 'rows' ? `${result.rows.length}${result.more ? '+' : ''} row(s).` : 'Done.';
        if (result.kind !== 'rows') {
          await load();
          if (current) await showTable(current.name);
        }
      } catch (error) {
        status.textContent = String(error?.message ?? error);
      }
    };
    sqlBox.addEventListener('keydown', (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') { ev.preventDefault(); runSql(); }
    });
    const runBtn = el('button', { type: 'button', class: 'cp-button primary', text: 'Run SQL', onclick: runSql });

    body.append(
      el('div', { class: 'appdata-db-main' },
        el('nav', { class: 'appdata-side' }, el('h3', { text: 'Tables' }), tables),
        el('div', { class: 'appdata-content' }, pager, addRowHost, grid)),
      el('div', { class: 'appdata-sql' }, el('h3', { text: 'SQL' }), sqlBox, el('div', { class: 'em-actions' }, runBtn), sqlOut),
      status,
      el('p', { class: 'cp-note', text: 'Opened as a second connection through /usr/lib/libsqlite3.dylib over the live app container: the app sees changes on its next query (CoreData / SwiftData managed object caches may need a reload to refresh already-faulted objects).' }),
    );
    try {
      await load();
      const first = info.find((t) => t.type === 'table' && !/^Z_METADATA$|^Z_PRIMARYKEY$|^Z_MODELCACHE$/i.test(t.name)) ?? info[0];
      if (first) await showTable(first.name);
      else status.textContent = 'Database has no user tables yet.';
    } catch (error) {
      status.textContent = String(error?.message ?? error);
    }
    return body;
  }

  // ---- Tab 3: Keychain (Security.framework items) ------------------------------------------------------------------

  async function renderKeychain(container) {
    const body = el('div', { class: 'appdata-modal' });
    const table = el('table', { class: 'appdata-table appdata-kc-table' });
    const status = el('p', { class: 'appdata-status', role: 'status', 'aria-live': 'polite' });
    container.replaceChildren(body);

    const apply = async (change, doneMsg) => {
      status.textContent = 'Saving…';
      try {
        const res = await ask({ op: 'edit-keychain', change });
        paint(res.items ?? []);
        status.textContent = doneMsg;
        onTrace(`app data: Keychain — ${doneMsg}`);
        await refresh();
      } catch (error) {
        status.textContent = String(error?.message ?? error);
      }
    };

    const paint = (items) => {
      const rows = items.map((item) => {
        const primary = item.secClass === 'inet'
          ? `${item.server || '—'}${item.port ? `:${item.port}` : ''}${item.path || ''}`
          : (item.service || '—');
        const labelInput = Object.assign(el('input', { type: 'text', 'aria-label': 'Label', spellcheck: 'false', disabled: !item.editable }), { value: item.label || '' });
        const valInput = Object.assign(el('input', {
          type: 'text',
          'aria-label': 'Secret value',
          spellcheck: 'false',
          disabled: !item.editable,
          placeholder: item.isBinary ? 'hex bytes' : '',
        }), { value: item.isBinary ? item.valueHex : item.value });
        const saveBtn = item.editable
          ? el('button', {
            type: 'button',
            class: 'cp-button',
            text: 'Save',
            onclick: () => apply({
              action: 'update',
              index: item.index,
              id: item.id,
              secClass: item.secClass,
              service: item.service,
              server: item.server,
              port: item.port,
              path: item.path,
              account: item.account,
              accessGroup: item.accessGroup,
              label: labelInput.value,
              value: valInput.value,
              isBinary: item.isBinary,
            }, `Keychain item "${item.account || primary}" saved.`),
          })
          : null;
        const delBtn = el('button', {
          type: 'button',
          class: 'cp-button danger',
          text: 'Delete',
          onclick: async () => {
            if (await askUser(`Delete Keychain ${item.classLabel} "${item.account || primary}"?`)) {
              apply({
                action: 'delete',
                index: item.index,
                id: item.id,
                secClass: item.secClass,
                service: item.service,
                server: item.server,
                account: item.account,
                accessGroup: item.accessGroup,
              }, `Keychain item deleted.`);
            }
          },
        });
        return el(
          'tr',
          {},
          el('td', {}, el('span', { class: `appdata-kind ${item.secClass === 'inet' ? 'db' : ''}`, text: item.secClass })),
          el('td', { text: primary, title: primary }),
          el('td', { text: item.account || '—', title: item.account || '' }),
          el('td', {}, labelInput),
          el('td', {}, valInput),
          el('td', { class: 'appdata-actions' }, saveBtn, delBtn),
        );
      });

      // Add new Keychain item row
      const clsSel = el(
        'select',
        { 'aria-label': 'Keychain class' },
        el('option', { value: 'genp', text: 'genp (Generic)' }),
        el('option', { value: 'inet', text: 'inet (Internet)' }),
      );
      const svcInput = el('input', { type: 'text', placeholder: 'service (or server)', spellcheck: 'false', 'aria-label': 'Service or server' });
      const acctInput = el('input', { type: 'text', placeholder: 'account', spellcheck: 'false', 'aria-label': 'Account' });
      const lblInput = el('input', { type: 'text', placeholder: 'label (optional)', spellcheck: 'false', 'aria-label': 'Label' });
      const secInput = el('input', { type: 'text', placeholder: 'secret value', spellcheck: 'false', 'aria-label': 'Secret value' });
      const addBtn = el('button', {
        type: 'button',
        class: 'cp-button primary',
        text: 'Add',
        onclick: () => {
          const secClass = clsSel.value;
          const p = svcInput.value.trim();
          const acct = acctInput.value.trim();
          if (!p && !acct) { status.textContent = 'Enter a service/server or account name.'; svcInput.focus(); return; }
          apply({
            action: 'add',
            secClass,
            ...(secClass === 'genp' ? { service: p } : { server: p }),
            account: acct,
            label: lblInput.value.trim(),
            value: secInput.value,
          }, `Keychain item "${acct || p}" added.`);
        },
      });
      secInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addBtn.click(); } });

      table.replaceChildren(
        el('thead', {}, el('tr', {}, el('th', { text: 'Class' }), el('th', { text: 'Service / Server' }), el('th', { text: 'Account' }), el('th', { text: 'Label' }), el('th', { text: 'Value' }), el('th', { text: '' }))),
        el('tbody', {}, ...rows, el('tr', { class: 'appdata-new' }, el('td', {}, clsSel), el('td', {}, svcInput), el('td', {}, acctInput), el('td', {}, lblInput), el('td', {}, secInput), el('td', { class: 'appdata-actions' }, addBtn))),
      );
    };

    body.append(
      el('p', {
        class: 'cp-note',
        text: overview?.live
          ? 'Security.framework Keychain items stored for this bundle ID. Adding, saving, or deleting calls SecItemAdd / SecItemUpdate / SecItemDelete live in the running app.'
          : 'Persisted Keychain items for this bundle ID (stored alongside the container in IndexedDB). Edits apply on next launch.',
      }),
      el('div', { class: 'appdata-grid' }, table),
      status,
    );
    try {
      const res = await ask({ op: 'keychain' });
      paint(res.items ?? []);
    } catch (error) {
      status.textContent = String(error?.message ?? error);
    }
    return body;
  }

  // ---- Tab 4: Files (live sandbox explorer & inline visual editor) -------------------------------------------------

  async function downloadContainerFile(relPath) {
    const res = await ask({ op: 'download-file', path: relPath });
    if (!res?.bytes) return;
    const url = URL.createObjectURL(new Blob([res.bytes]));
    const a = doc.createElement('a');
    a.href = url;
    a.download = res.name || relPath.split('/').pop() || 'file';
    doc.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function renderFiles(initialPath, container) {
    const body = el('div', { class: 'appdata-modal appdata-db' });
    const search = el('input', { type: 'search', class: 'appdata-search', placeholder: 'Filter files (Documents, Library, .json, .plist…)', 'aria-label': 'Filter container files', spellcheck: 'false' });
    const newBtn = el('button', { type: 'button', class: 'cp-button', text: '+ New file' });
    const uploadInput = el('input', { type: 'file', hidden: true });
    const uploadBtn = el('button', { type: 'button', class: 'cp-button', text: 'Upload file…', onclick: () => uploadInput.click() });
    const toolbar = el('div', { class: 'appdata-pager' }, search, newBtn, uploadBtn, uploadInput);
    const newFormHost = el('div', { class: 'appdata-add-row-host', hidden: true });

    const listEl = el('ul', { class: 'appdata-tables appdata-file-list', 'aria-label': 'Sandbox files' });
    const viewer = el('div', { class: 'appdata-content appdata-file-viewer' });
    const status = el('p', { class: 'appdata-status', role: 'status', 'aria-live': 'polite' });

    container.replaceChildren(body);
    body.append(
      toolbar,
      newFormHost,
      el('div', { class: 'appdata-db-main appdata-files-main' },
        el('nav', { class: 'appdata-side appdata-files-side' }, el('h3', { text: 'Sandbox files' }), listEl),
        viewer),
      status,
    );

    let allFiles = [];
    let selectedPath = initialPath;

    const renderList = () => {
      const q = search.value.trim().toLowerCase();
      const filtered = q ? allFiles.filter((f) => f.path.toLowerCase().includes(q)) : allFiles;
      if (!filtered.length) {
        listEl.replaceChildren(el('li', {}, el('p', { class: 'cp-note', text: allFiles.length ? 'No matching files.' : 'No files in container yet.' })));
        return;
      }
      listEl.replaceChildren(...filtered.map((f) => el(
        'li',
        {},
        el(
          'button',
          {
            type: 'button',
            'data-path': f.path,
            'aria-current': selectedPath === f.path ? 'true' : 'false',
            onclick: () => openFile(f.path),
          },
          el('div', { class: 'appdata-file-row-head' }, el('strong', { text: f.name, title: f.path }), el('span', { class: `appdata-kind ${f.kind === 'sqlite' ? 'db' : ''}`, text: f.kind.toUpperCase() })),
          el('small', { text: `${f.folder ? `${f.folder}/ · ` : ''}${formatBytes(f.size)}` }),
        ),
      )));
    };

    async function openFile(relPath) {
      selectedPath = relPath;
      for (const b of listEl.querySelectorAll('button[data-path]')) {
        b.setAttribute('aria-current', b.dataset.path === relPath ? 'true' : 'false');
      }
      viewer.replaceChildren(el('p', { class: 'cp-note', text: 'Reading…' }));
      try {
        const entryMeta = allFiles.find((f) => f.path === relPath);
        let file;
        let bundleBytes = null;
        if (entryMeta?.bundlePath) {
          const bundle = getBundle?.();
          if (!bundle) throw new Error('App bundle is not loaded.');
          bundleBytes = await bundle.read(entryMeta.bundlePath);
          const isBin = bundleBytes.length >= 6 && String.fromCharCode(...bundleBytes.subarray(0, 6)) === 'bplist';
          let plistXml = null, plistError = null, text = null;
          try {
            const parsed = parsePlist(bundleBytes);
            plistXml = plistToXml(parsed);
            if (!isBin) text = new TextDecoder().decode(bundleBytes);
          } catch (e) {
            plistError = e.message;
            if (!isBin) text = new TextDecoder().decode(bundleBytes);
          }
          const hexParts = [];
          for (let i = 0; i < Math.min(bundleBytes.length, 4096); i++) hexParts.push(bundleBytes[i].toString(16).padStart(2, '0'));
          file = {
            path: entryMeta.path,
            name: entryMeta.name,
            size: bundleBytes.length,
            kind: 'plist',
            isBinaryPlist: isBin,
            readOnly: true,
            editable: false,
            truncated: false,
            text,
            plistXml,
            plistError,
            hex: hexParts.join(''),
          };
        } else {
          file = await ask({ op: 'read-file', path: relPath });
        }

        const headActions = [];
        const prefMatch = !file.readOnly ? /^Library\/Preferences\/(.+)\.plist$/i.exec(file.path) : null;
        if (file.kind === 'sqlite') {
          headActions.push(el('button', { type: 'button', class: 'cp-button primary', text: 'Open in SQLite', onclick: () => view?.select('sqlite', file.path) }));
        } else if (prefMatch) {
          headActions.push(el('button', { type: 'button', class: 'cp-button primary', text: 'Open in Preferences', onclick: () => view?.select('prefs', prefMatch[1]) }));
        }

        // Parse Property Lists (.plist — XML or bplist00) for Xcode-style Property List Inspector / Editor
        let parsedPlist = undefined;
        const plistSourceXml = file.plistXml ?? (file.kind === 'plist' ? file.text : null);
        if (file.kind === 'plist' && typeof plistSourceXml === 'string' && plistSourceXml.trim()) {
          try { parsedPlist = parsePlist(new TextEncoder().encode(plistSourceXml)); } catch { parsedPlist = undefined; }
        }

        let editorEl = null;
        let plistWidget = null;
        let plistMode = parsedPlist !== undefined ? 'plist' : 'raw'; // 'plist' | 'raw' | 'hex'
        let plistHost = null;

        if (file.editable || (parsedPlist !== undefined && plistSourceXml)) {
          editorEl = el('textarea', {
            class: 'appdata-file-editor',
            spellcheck: 'false',
            readonly: !file.editable,
            'aria-label': `Contents of ${file.path}`,
          }, plistSourceXml ?? file.text ?? '');
          if (file.kind === 'json' && file.editable) {
            headActions.push(el('button', {
              type: 'button',
              class: 'cp-button',
              text: 'Format JSON',
              onclick: () => {
                try { editorEl.value = `${JSON.stringify(JSON.parse(editorEl.value), null, 2)}\n`; status.textContent = 'Formatted JSON.'; }
                catch (e) { status.textContent = `Invalid JSON: ${e.message}`; }
              },
            }));
          }
        }

        if (parsedPlist !== undefined) {
          const rootLabel = /(?:^|\/)Info\.plist$/i.test(file.path) ? 'Information Property List' : file.name;
          plistWidget = createPlistViewer({
            value: parsedPlist,
            rootLabel,
            editable: !!file.editable,
            doc,
            onChange: () => { if (editorEl) editorEl.value = plistWidget.toXml(); },
          });
          plistHost = el('div', { class: 'appdata-plist-host' }, plistWidget.element);
          const hexEl = file.hex ? el('pre', { class: 'appdata-file-pre', text: formatHexDump(file.hex, file.size) }) : null;

          const modeButtons = [];
          const setMode = (next) => {
            if (next === 'raw' && plistMode === 'plist' && plistWidget && editorEl) {
              editorEl.value = plistWidget.toXml();
            } else if (next === 'plist' && plistMode === 'raw' && editorEl) {
              try {
                const reparsed = parsePlist(new TextEncoder().encode(editorEl.value));
                plistWidget = createPlistViewer({
                  value: reparsed,
                  rootLabel,
                  editable: !!file.editable,
                  doc,
                  onChange: () => { if (editorEl) editorEl.value = plistWidget.toXml(); },
                });
              } catch (e) {
                status.textContent = `Invalid XML plist: ${e.message}`;
                return;
              }
            }
            plistMode = next;
            for (const b of modeButtons) b.setAttribute('aria-pressed', String(b.dataset.mode === next));
            if (next === 'plist') plistHost.replaceChildren(plistWidget.element);
            else if (next === 'raw' && editorEl) plistHost.replaceChildren(editorEl);
            else if (next === 'hex' && hexEl) plistHost.replaceChildren(hexEl);
          };
          const modes = [['plist', 'Property List'], ['raw', 'Raw XML'], ...(hexEl && file.isBinaryPlist ? [['hex', 'Hex']] : [])];
          const seg = el('span', { class: 'appdata-seg', role: 'group', 'aria-label': 'Property list view mode' });
          for (const [id, lbl] of modes) {
            const b = el('button', { type: 'button', class: 'cp-button appdata-seg-btn', 'data-mode': id, 'aria-pressed': String(id === plistMode), text: lbl, onclick: () => setMode(id) });
            modeButtons.push(b);
            seg.append(b);
          }
          headActions.push(seg);
        }

        if (file.editable && editorEl) {
          const saveBtn = el('button', {
            type: 'button',
            class: 'cp-button primary',
            text: 'Save',
            onclick: async () => {
              status.textContent = 'Saving…';
              try {
                const payloadText = plistMode === 'plist' && plistWidget ? plistWidget.toXml() : editorEl.value;
                const res = await ask({ op: 'write-file', path: file.path, text: payloadText });
                status.textContent = `Saved ${res.path} (${formatBytes(res.size)}).`;
                onTrace(`app data: wrote ${res.path} (${res.size} B)`);
                await loadFiles(file.path);
              } catch (e) { status.textContent = String(e?.message ?? e); }
            },
          });
          editorEl.addEventListener('keydown', (ev) => {
            if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveBtn.click(); }
          });
          headActions.push(saveBtn);
        }

        if (!file.readOnly) {
          const replaceInput = el('input', { type: 'file', hidden: true });
          replaceInput.addEventListener('change', async () => {
            const picked = replaceInput.files?.[0];
            replaceInput.value = '';
            if (!picked) return;
            try {
              const b64 = arrayBufferToBase64(await picked.arrayBuffer());
              const res = await ask({ op: 'write-file', path: file.path, base64: b64 });
              status.textContent = `Replaced ${res.path} (${formatBytes(res.size)}).`;
              await loadFiles(file.path);
            } catch (e) { status.textContent = String(e?.message ?? e); }
          });
          headActions.push(
            el('button', { type: 'button', class: 'cp-button', text: 'Replace…', onclick: () => replaceInput.click() }),
            replaceInput,
          );
        }

        headActions.push(
          el('button', {
            type: 'button',
            class: 'cp-button',
            text: 'Download',
            onclick: () => {
              if (bundleBytes) {
                const url = URL.createObjectURL(new Blob([bundleBytes]));
                const a = doc.createElement('a');
                a.href = url; a.download = file.name || 'Info.plist';
                doc.body.append(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              } else {
                downloadContainerFile(file.path);
              }
            },
          }),
        );

        if (!file.readOnly) {
          headActions.push(
            el('button', {
              type: 'button',
              class: 'cp-button danger',
              text: 'Delete',
              onclick: async () => {
                if (!await askUser(`Delete file "${file.path}" from the app container?`)) return;
                try {
                  await ask({ op: 'delete-file', path: file.path });
                  status.textContent = `Deleted ${file.path}.`;
                  onTrace(`app data: deleted ${file.path}`);
                  selectedPath = null;
                  await loadFiles(null);
                } catch (e) { status.textContent = String(e?.message ?? e); }
              },
            }),
          );
        }

        const formatTag = file.kind === 'plist'
          ? (file.isBinaryPlist ? 'Binary Property List (bplist00)' : 'XML Property List')
          : file.kind;
        const header = el(
          'div',
          { class: 'appdata-file-head' },
          el('div', { class: 'appdata-file-title' }, el('strong', { text: file.path }), el('small', { text: `${formatBytes(file.size)} · ${formatTag}${file.readOnly ? ' · read-only bundle' : ''}${file.truncated ? ' (truncated preview)' : ''}` })),
          el('div', { class: 'appdata-file-actions' }, ...headActions),
        );

        const contentNodes = [header];
        if (plistHost) {
          contentNodes.push(plistHost);
        } else if (editorEl) {
          contentNodes.push(editorEl);
        } else if (file.plistJson !== undefined) {
          contentNodes.push(
            el('p', { class: 'cp-note', text: 'Binary property list (bplist00) decoded as JSON:' }),
            el('pre', { class: 'appdata-file-pre', text: file.plistJson }),
          );
        } else {
          contentNodes.push(
            el('pre', { class: 'appdata-file-pre', text: formatHexDump(file.hex, file.size) }),
          );
        }
        viewer.replaceChildren(...contentNodes);
      } catch (error) {
        viewer.replaceChildren(el('p', { class: 'cp-note', text: String(error?.message ?? error) }));
      }
    }

    async function loadFiles(keepPath) {
      const res = await ask({ op: 'files' });
      const containerFiles = res.files ?? [];
      const bundle = getBundle?.();
      const bundleEntries = [];
      if (bundle?.has?.('Info.plist')) {
        bundleEntries.push({
          path: 'Bundle/Info.plist',
          name: 'Info.plist',
          folder: 'App Bundle',
          size: bundle.size?.('Info.plist') ?? 0,
          kind: 'plist',
          bundlePath: 'Info.plist',
          readOnly: true,
        });
      }
      allFiles = [...bundleEntries, ...containerFiles];
      if (overview) overview.files = containerFiles;
      renderList();
      const target = keepPath && allFiles.some((f) => f.path === keepPath) ? keepPath : allFiles[0]?.path ?? null;
      if (target) await openFile(target);
      else viewer.replaceChildren(el('p', { class: 'cp-note', text: 'Select a file on the left, or use "+ New file" / "Upload file…" to add one to the app sandbox.' }));
    }

    newBtn.addEventListener('click', () => {
      if (!newFormHost.hidden) { newFormHost.hidden = true; newFormHost.replaceChildren(); return; }
      const pathInp = el('input', { type: 'text', value: 'Documents/new-file.txt', spellcheck: 'false', 'aria-label': 'Relative path inside container' });
      const contentInp = el('textarea', { rows: 6, placeholder: 'Initial file contents (UTF-8 text)', spellcheck: 'false', 'aria-label': 'File contents' });
      const createBtn = el('button', {
        type: 'button',
        class: 'cp-button primary',
        text: 'Create file',
        onclick: async () => {
          const p = pathInp.value.trim();
          if (!p) return;
          try {
            const res = await ask({ op: 'write-file', path: p, text: contentInp.value });
            status.textContent = `Created ${res.path} (${formatBytes(res.size)}).`;
            newFormHost.hidden = true;
            newFormHost.replaceChildren();
            await refresh();
            await loadFiles(res.path);
          } catch (e) { status.textContent = String(e?.message ?? e); }
        },
      });
      const cancelBtn = el('button', { type: 'button', class: 'cp-button', text: 'Cancel', onclick: () => { newFormHost.hidden = true; newFormHost.replaceChildren(); } });
      newFormHost.replaceChildren(
        el('div', { class: 'appdata-add-row-grid' },
          el('label', { class: 'appdata-add-row-field' }, el('span', { text: 'Path (relative to app container)' }), pathInp),
          el('label', { class: 'appdata-add-row-field' }, el('span', { text: 'Contents' }), contentInp)),
        el('div', { class: 'appdata-pager' }, createBtn, cancelBtn),
      );
      newFormHost.hidden = false;
      pathInp.focus();
      pathInp.select();
    });

    uploadInput.addEventListener('change', async () => {
      const picked = uploadInput.files?.[0];
      uploadInput.value = '';
      if (!picked) return;
      try {
        const b64 = arrayBufferToBase64(await picked.arrayBuffer());
        const targetPath = `Documents/${picked.name}`;
        const res = await ask({ op: 'write-file', path: targetPath, base64: b64 });
        status.textContent = `Uploaded ${res.path} (${formatBytes(res.size)}).`;
        await refresh();
        await loadFiles(res.path);
      } catch (e) { status.textContent = String(e?.message ?? e); }
    });

    search.addEventListener('input', renderList);
    try {
      await loadFiles(initialPath);
    } catch (error) {
      status.textContent = String(error?.message ?? error);
    }
    return body;
  }

  return {
    refresh,
    open,
    openPrefs: (name) => open({ tab: 'prefs', name }),
    openDatabase: (name) => open({ tab: 'sqlite', name }),
    openKeychain: () => open({ tab: 'keychain' }),
    openFiles: (path) => open({ tab: 'files', name: path }),
    get overview() { return overview; },
    reset() {
      overview = null;
      view?.modal?.close?.('reset');
      view = null;
      updateSummaryChrome(null);
    },
  };
}
