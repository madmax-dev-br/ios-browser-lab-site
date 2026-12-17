// Xcode-style Property List (Info.plist & *.plist) visual tree viewer and editor.
// Renders Dictionaries, Arrays, Strings, Numbers, Booleans, Dates, and Data in Xcode's classic
// 3-column Key / Type / Value outline with collapsible containers, friendly Xcode key names
// ("Bundle identifier", "Application Scene Manifest", "Privacy - Camera Usage Description", ...),
// a "Raw keys" toggle, live search/filter, and optional inline editing + XML plist serialization.

export const XCODE_KEY_LABELS = Object.freeze({
  CFBundleDevelopmentRegion: 'Localization native development region',
  CFBundleDisplayName: 'Bundle display name',
  CFBundleDocumentTypes: 'Document types',
  CFBundleExecutable: 'Executable file',
  CFBundleIconFile: 'Icon file',
  CFBundleIconName: 'Icon Name',
  CFBundleIcons: 'Icon files (iOS 5)',
  'CFBundleIcons~ipad': 'Icon files (iPad)',
  CFBundleIdentifier: 'Bundle identifier',
  CFBundleInfoDictionaryVersion: 'InfoDictionary version',
  CFBundleLocalizations: 'Localizations',
  CFBundleName: 'Bundle name',
  CFBundlePackageType: 'Bundle OS Type code',
  CFBundlePrimaryIcon: 'Primary Icon',
  CFBundleShortVersionString: 'Bundle version string (short)',
  CFBundleSignature: 'Bundle creator OS Type code',
  CFBundleSupportedPlatforms: 'Supported platforms',
  CFBundleURLIconFile: 'URL Icon File',
  CFBundleURLName: 'URL identifier',
  CFBundleURLSchemes: 'URL Schemes',
  CFBundleURLTypes: 'URL types',
  CFBundleVersion: 'Bundle version',
  DTCompiler: 'Compiler',
  DTPlatformBuild: 'Platform Build',
  DTPlatformName: 'Platform Name',
  DTPlatformVersion: 'Platform Version',
  DTSDKBuild: 'SDK Build',
  DTSDKName: 'SDK Name',
  DTXcode: 'Xcode Version',
  DTXcodeBuild: 'Xcode Build',
  GADApplicationIdentifier: 'Google Ads Application ID',
  GADIsAdManagerApp: 'Google Ad Manager App',
  ITSAppUsesNonExemptEncryption: 'App Uses Non-Exempt Encryption',
  LSApplicationCategoryType: 'Application Category',
  LSApplicationQueriesSchemes: 'Queried URL Schemes',
  LSRequiresIPhoneOS: 'Application requires iPhone environment',
  LSSupportsOpeningDocumentsInPlace: 'Supports opening documents in place',
  MinimumOSVersion: 'MinimumOSVersion',
  NSAllowsArbitraryLoads: 'Allow Arbitrary Loads',
  NSAllowsArbitraryLoadsInWebContent: 'Allow Arbitrary Loads in Web Content',
  NSAllowsLocalNetworking: 'Allow Local Networking',
  NSAppTransportSecurity: 'App Transport Security Settings',
  NSBluetoothAlwaysUsageDescription: 'Privacy - Bluetooth Always Usage Description',
  NSBluetoothPeripheralUsageDescription: 'Privacy - Bluetooth Peripheral Usage Description',
  NSCalendarsUsageDescription: 'Privacy - Calendars Usage Description',
  NSCameraUsageDescription: 'Privacy - Camera Usage Description',
  NSContactsUsageDescription: 'Privacy - Contacts Usage Description',
  NSExceptionAllowsInsecureHTTPLoads: 'Allows Insecure HTTP Loads',
  NSExceptionDomains: 'Exception Domains',
  NSFaceIDUsageDescription: 'Privacy - Face ID Usage Description',
  NSHealthShareUsageDescription: 'Privacy - Health Share Usage Description',
  NSHealthUpdateUsageDescription: 'Privacy - Health Update Usage Description',
  NSIncludesSubdomains: 'Includes Subdomains',
  NSLocalNetworkUsageDescription: 'Privacy - Local Network Usage Description',
  NSLocationAlwaysAndWhenInUseUsageDescription: 'Privacy - Location Always and When In Use Usage Description',
  NSLocationAlwaysUsageDescription: 'Privacy - Location Always Usage Description',
  NSLocationWhenInUseUsageDescription: 'Privacy - Location When In Use Usage Description',
  NSMicrophoneUsageDescription: 'Privacy - Microphone Usage Description',
  NSMotionUsageDescription: 'Privacy - Motion Usage Description',
  NSPhotoLibraryAddUsageDescription: 'Privacy - Photo Library Additions Usage Description',
  NSPhotoLibraryUsageDescription: 'Privacy - Photo Library Usage Description',
  NSRemindersUsageDescription: 'Privacy - Reminders Usage Description',
  NSSpeechRecognitionUsageDescription: 'Privacy - Speech Recognition Usage Description',
  NSUserTrackingUsageDescription: 'Privacy - Tracking Usage Description',
  SKAdNetworkIdentifier: 'SKAdNetwork Identifier',
  SKAdNetworkItems: 'SKAdNetwork Items',
  UIAppFonts: 'Fonts provided by application',
  UIApplicationSceneManifest: 'Application Scene Manifest',
  UIApplicationSupportsIndirectInputEvents: 'Application supports indirect input events',
  UIApplicationSupportsMultipleScenes: 'Enable Multiple Windows',
  UIBackgroundModes: 'Required background modes',
  UIDeviceFamily: 'Targeted Device Family',
  UIFileSharingEnabled: 'Application supports iTunes file sharing',
  UILaunchScreen: 'Launch Screen',
  UILaunchStoryboardName: 'Launch screen interface file base name',
  UIMainStoryboardFile: 'Main storyboard file base name',
  UIRequiredDeviceCapabilities: 'Required device capabilities',
  UIRequiresFullScreen: 'Requires full screen',
  UISceneClassName: 'Class Name',
  UISceneConfigurationName: 'Configuration Name',
  UISceneConfigurations: 'Scene Configuration',
  UISceneDelegateClassName: 'Delegate Class Name',
  UISceneStoryboardFile: 'Storyboard Name',
  UIStatusBarHidden: 'Status bar is initially hidden',
  UIStatusBarStyle: 'Status bar style',
  UISupportedInterfaceOrientations: 'Supported interface orientations (iPhone)',
  'UISupportedInterfaceOrientations~ipad': 'Supported interface orientations (iPad)',
  UIUserInterfaceStyle: 'Appearance',
  UIViewControllerBasedStatusBarAppearance: 'View controller-based status bar appearance',
  UIWindowSceneSessionRoleApplication: 'Application Session Role',
});

export const PLIST_TYPES = ['String', 'Number', 'Boolean', 'Date', 'Data', 'Dictionary', 'Array'];

/** Maps a raw Info.plist key (e.g. CFBundleIdentifier) to its Xcode human-readable label. */
export function friendlyPlistKey(key) {
  if (!key) return '';
  if (XCODE_KEY_LABELS[key]) return XCODE_KEY_LABELS[key];
  const m = /^NS([A-Za-z0-9]+)UsageDescription$/.exec(key);
  if (m) {
    const words = m[1].replace(/([a-z])([A-Z])/g, '$1 $2');
    return `Privacy - ${words} Usage Description`;
  }
  return key;
}

/** Returns Xcode's canonical type name for a parsed plist JS value. */
export function plistTypeOf(v) {
  if (v === null || v === undefined) return 'String';
  if (typeof v === 'boolean') return 'Boolean';
  if (typeof v === 'number' || typeof v === 'bigint') return 'Number';
  if (v instanceof Date) return 'Date';
  if (v instanceof Uint8Array) return 'Data';
  if (Array.isArray(v)) return 'Array';
  if (typeof v === 'object') {
    if (typeof v.__plistFloat === 'number') return 'Number';
    if (typeof v.uid === 'number') return 'Number';
    return 'Dictionary';
  }
  return 'String';
}

function bytesToHex(bytes, maxLen = bytes.length) {
  const n = Math.min(bytes.length, maxLen);
  let out = '';
  for (let i = 0; i < n; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex) {
  const clean = String(hex ?? '').replace(/[^0-9a-f]/gi, '');
  if (clean.length % 2 !== 0) throw new Error('Hex data must have an even number of hex characters');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return globalThis.btoa(bin);
}

function xmlEscape(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/** Serializes any parsed plist value (plain objects, null-proto dicts, arrays, Date, Uint8Array, bool, num, string) to XML 1.0 plist text. */
export function plistToXml(value) {
  const render = (v, depth) => {
    const pad = '\t'.repeat(depth);
    if (v === null || v === undefined) return `${pad}<string></string>`;
    if (typeof v === 'boolean') return `${pad}<${v ? 'true' : 'false'}/>`;
    if (typeof v === 'bigint') return `${pad}<integer>${v.toString()}</integer>`;
    if (typeof v === 'number') {
      if (Number.isInteger(v)) return `${pad}<integer>${v}</integer>`;
      return `${pad}<real>${Number.isFinite(v) ? String(v) : '0.0'}</real>`;
    }
    if (v instanceof Date) {
      const iso = Number.isFinite(v.getTime()) ? v.toISOString().replace(/\.\d{3}Z$/, 'Z') : '1970-01-01T00:00:00Z';
      return `${pad}<date>${iso}</date>`;
    }
    if (v instanceof Uint8Array) return `${pad}<data>${bytesToBase64(v)}</data>`;
    if (Array.isArray(v)) {
      if (!v.length) return `${pad}<array/>`;
      return `${pad}<array>\n${v.map((item) => render(item, depth + 1)).join('\n')}\n${pad}</array>`;
    }
    if (typeof v === 'object') {
      if (typeof v.__plistFloat === 'number') return `${pad}<real>${v.__plistFloat}</real>`;
      if (typeof v.uid === 'number') return `${pad}<integer>${v.uid}</integer>`;
      const entries = Object.entries(v);
      if (!entries.length) return `${pad}<dict/>`;
      const body = entries.map(([k, val]) => `${pad}\t<key>${xmlEscape(k)}</key>\n${render(val, depth + 1)}`).join('\n');
      return `${pad}<dict>\n${body}\n${pad}</dict>`;
    }
    return `${pad}<string>${xmlEscape(v)}</string>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${render(value, 0)}\n</plist>\n`;
}

function clonePlistValue(v) {
  if (v === null || v === undefined || typeof v !== 'object') return v;
  if (v instanceof Date) return new Date(v.getTime());
  if (v instanceof Uint8Array) return v.slice();
  if (Array.isArray(v)) return v.map(clonePlistValue);
  if (typeof v.__plistFloat === 'number') return { __plistFloat: v.__plistFloat };
  if (typeof v.uid === 'number') return { uid: v.uid };
  const out = {};
  for (const [k, val] of Object.entries(v)) out[k] = clonePlistValue(val);
  return out;
}

function defaultForType(type) {
  switch (type) {
    case 'Dictionary': return {};
    case 'Array': return [];
    case 'Boolean': return false;
    case 'Number': return 0;
    case 'Date': return new Date();
    case 'Data': return new Uint8Array(0);
    default: return '';
  }
}

function formatLeafDisplay(type, v) {
  if (type === 'Boolean') return v ? 'YES' : 'NO';
  if (type === 'Date') return v instanceof Date && Number.isFinite(v.getTime()) ? v.toISOString().replace(/\.\d{3}Z$/, 'Z') : String(v ?? '');
  if (type === 'Data') {
    const bytes = v instanceof Uint8Array ? v : new Uint8Array(0);
    if (!bytes.length) return '<0 bytes>';
    const hex = bytesToHex(bytes, 32);
    return `<${bytes.length} B: ${hex}${bytes.length > 32 ? '…' : ''}>`;
  }
  if (type === 'Number') {
    if (v && typeof v === 'object' && typeof v.__plistFloat === 'number') return String(v.__plistFloat);
    if (v && typeof v === 'object' && typeof v.uid === 'number') return `UID(${v.uid})`;
    return String(v);
  }
  return String(v ?? '');
}

function parseScalarFromText(type, text) {
  if (type === 'Boolean') return text === 'true' || text === 'YES';
  if (type === 'Number') {
    const t = String(text).trim();
    if (!t) return 0;
    if (/^-?\d+$/.test(t)) {
      const n = Number(t);
      return Number.isSafeInteger(n) ? n : BigInt(t);
    }
    const f = Number(t);
    return Number.isFinite(f) ? { __plistFloat: f } : 0;
  }
  if (type === 'Date') {
    const d = new Date(String(text).trim());
    return Number.isFinite(d.getTime()) ? d : new Date();
  }
  if (type === 'Data') {
    try { return hexToBytes(text); } catch { return new Uint8Array(0); }
  }
  return String(text ?? '');
}

/**
 * Builds an Xcode-style Property List outline viewer/editor DOM widget.
 *
 * @param {object} options
 * @param {any} options.value - Parsed plist root value (dict, array, or scalar)
 * @param {string} [options.rootLabel] - Label for the root row (e.g. 'Information Property List' or 'Root')
 * @param {boolean} [options.editable=false] - Enable inline editing, type switching, and add/delete rows
 * @param {boolean} [options.rawKeysDefault=false] - Start showing raw keys instead of Xcode friendly names
 * @param {Document} [options.doc] - DOM document
 * @param {function} [options.onChange] - Invoked whenever an edit mutates the tree
 */
export function createPlistViewer({
  value,
  rootLabel = 'Information Property List',
  editable = false,
  rawKeysDefault = false,
  doc = globalThis.document,
  onChange = null,
}) {
  let rootVal = clonePlistValue(value);
  let rawKeys = !!rawKeysDefault;
  const collapsed = new Set();

  // Pre-collapse deep nested containers (depth >= 2) with many items so large Info.plists open cleanly readable
  function initCollapse(val, path, depth) {
    const type = plistTypeOf(val);
    if (type !== 'Dictionary' && type !== 'Array') return;
    const entries = type === 'Array' ? val.map((x, i) => [String(i), x]) : Object.entries(val);
    if (depth >= 2 && entries.length > 4) collapsed.add(path);
    for (const [k, child] of entries) initCollapse(child, `${path}/${k}`, depth + 1);
  }
  initCollapse(rootVal, '$', 0);

  const el = (tag, props = {}, ...children) => {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') { if (v) node.className = v; }
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : String(v));
    }
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  };

  const searchInput = el('input', {
    type: 'search',
    class: 'plist-search',
    placeholder: 'Filter keys or values…',
    'aria-label': 'Filter property list',
    spellcheck: 'false',
  });
  const expandAllBtn = el('button', { type: 'button', class: 'cp-button', text: 'Expand all' });
  const collapseAllBtn = el('button', { type: 'button', class: 'cp-button', text: 'Collapse all' });
  const rawCheck = el('input', { type: 'checkbox' });
  rawCheck.checked = rawKeys;
  const rawLabel = el('label', { class: 'plist-raw-toggle', title: 'Show raw plist keys (e.g. CFBundleIdentifier) instead of Xcode names' }, rawCheck, ' Raw keys');

  const toolbar = el('div', { class: 'plist-toolbar' }, searchInput, expandAllBtn, collapseAllBtn, rawLabel);
  const tbody = el('tbody');
  const table = el(
    'table',
    { class: 'plist-table', role: 'treegrid', 'aria-label': rootLabel },
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        el('th', { class: 'plist-col-key', text: 'Key' }),
        el('th', { class: 'plist-col-type', text: 'Type' }),
        el('th', { class: 'plist-col-val', text: 'Value' }),
        editable ? el('th', { class: 'plist-col-act', text: '' }) : null,
      ),
    ),
    tbody,
  );
  const tableWrap = el('div', { class: 'plist-wrap' }, table);
  const container = el('div', { class: 'plist-viewer' }, toolbar, tableWrap);

  const notify = () => onChange?.(rootVal);

  function matchesSubtree(key, val, needle) {
    if (!needle) return true;
    const raw = String(key ?? '').toLowerCase();
    const friendly = friendlyPlistKey(String(key ?? '')).toLowerCase();
    if (raw.includes(needle) || friendly.includes(needle)) return true;
    const type = plistTypeOf(val);
    if (type === 'Dictionary') {
      return Object.entries(val).some(([k, c]) => matchesSubtree(k, c, needle));
    }
    if (type === 'Array') {
      return val.some((c, i) => matchesSubtree(`Item ${i}`, c, needle));
    }
    return formatLeafDisplay(type, val).toLowerCase().includes(needle);
  }

  function addEntryTo(parentVal, parentType, path) {
    collapsed.delete(path);
    if (parentType === 'Array') {
      parentVal.push('');
    } else if (parentType === 'Dictionary') {
      let name = 'New Item';
      let n = 2;
      while (Object.prototype.hasOwnProperty.call(parentVal, name)) name = `New Item ${n++}`;
      parentVal[name] = '';
    }
    notify();
    render();
  }

  function render() {
    const savedTop = tableWrap.scrollTop;
    const needle = searchInput.value.trim().toLowerCase();
    const rows = [];

    function pushRow({ keyLabel, rawKey, val, depth, path, parent, parentType, entryKey, isRoot }) {
      const type = plistTypeOf(val);
      const isContainer = type === 'Dictionary' || type === 'Array';
      const children = type === 'Array'
        ? val.map((item, idx) => ({ rawKey: `Item ${idx}`, entryKey: idx, val: item, path: `${path}/${idx}` }))
        : type === 'Dictionary'
          ? Object.entries(val).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => ({ rawKey: k, entryKey: k, val: v, path: `${path}/${k}` }))
          : [];

      if (needle && !isRoot && !matchesSubtree(rawKey, val, needle)) return;

      const isCollapsed = !needle && collapsed.has(path);

      // Column 1: Key (with tree indentation + disclosure triangle)
      const keyCell = el('td', { class: 'plist-key-cell' });
      const keyInner = el('div', { class: 'plist-key-inner' });
      keyInner.style.paddingLeft = `${depth * 18}px`;

      if (isContainer) {
        const twist = el('button', {
          type: 'button',
          class: 'plist-twist',
          'aria-label': isCollapsed ? 'Expand' : 'Collapse',
          text: isCollapsed ? '▸' : '▾',
          onclick: (e) => {
            e.stopPropagation();
            if (collapsed.has(path)) collapsed.delete(path);
            else collapsed.add(path);
            render();
          },
        });
        keyInner.append(twist);
      } else {
        keyInner.append(el('span', { class: 'plist-twist-spacer' }));
      }

      if (editable && !isRoot && parentType === 'Dictionary') {
        const keyInput = Object.assign(el('input', {
          type: 'text',
          class: 'plist-key-input',
          spellcheck: 'false',
          title: rawKey,
          'aria-label': 'Property key',
        }), { value: rawKey });
        keyInput.addEventListener('change', () => {
          const nextKey = keyInput.value.trim();
          if (!nextKey || nextKey === rawKey || Object.prototype.hasOwnProperty.call(parent, nextKey)) {
            keyInput.value = rawKey;
            return;
          }
          parent[nextKey] = parent[rawKey];
          delete parent[rawKey];
          notify();
          render();
        });
        keyInner.append(keyInput);
      } else {
        const displayKey = isRoot
          ? rootLabel
          : (parentType === 'Array' ? rawKey : (rawKeys ? rawKey : friendlyPlistKey(rawKey)));
        const keySpan = el('span', {
          class: `plist-key-name${isRoot ? ' is-root' : ''}${isContainer ? ' is-container' : ''}`,
          text: displayKey,
          title: rawKey && rawKey !== displayKey ? `${displayKey} (${rawKey})` : displayKey,
        });
        keyInner.append(keySpan);
        if (!isRoot && !rawKeys && rawKey && displayKey !== rawKey) {
          keyInner.append(el('span', { class: 'plist-raw-hint', text: rawKey }));
        }
      }
      keyCell.append(keyInner);

      // Column 2: Type badge / selector
      const typeCell = el('td', { class: 'plist-type-cell' });
      if (editable && !isRoot) {
        const sel = el(
          'select',
          { class: `plist-type-select is-${type.toLowerCase()}`, 'aria-label': 'Property type' },
          ...PLIST_TYPES.map((t) => el('option', { value: t, text: t, selected: t === type })),
        );
        sel.addEventListener('change', () => {
          const next = defaultForType(sel.value);
          parent[entryKey] = next;
          notify();
          render();
        });
        typeCell.append(sel);
      } else {
        typeCell.append(el('span', { class: `plist-type-pill is-${type.toLowerCase()}`, text: type }));
      }

      // Column 3: Value
      const valCell = el('td', { class: 'plist-val-cell' });
      if (isContainer) {
        const count = children.length;
        valCell.append(el('span', { class: 'plist-count', text: `(${count} ${count === 1 ? 'item' : 'items'})` }));
      } else if (editable) {
        if (type === 'Boolean') {
          const bSel = el(
            'select',
            { class: 'plist-val-input', 'aria-label': `Value of ${rawKey}` },
            el('option', { value: 'YES', text: 'YES', selected: val === true }),
            el('option', { value: 'NO', text: 'NO', selected: val !== true }),
          );
          bSel.addEventListener('change', () => { parent[entryKey] = bSel.value === 'YES'; notify(); });
          valCell.append(bSel);
        } else {
          const initStr = type === 'Data' ? bytesToHex(val instanceof Uint8Array ? val : new Uint8Array(0)) : formatLeafDisplay(type, val);
          const inp = Object.assign(el('input', {
            type: 'text',
            class: 'plist-val-input',
            spellcheck: 'false',
            'aria-label': `Value of ${rawKey}`,
            placeholder: type === 'Date' ? 'YYYY-MM-DDTHH:MM:SSZ' : type === 'Data' ? 'hex bytes' : '',
          }), { value: initStr });
          inp.addEventListener('change', () => {
            parent[entryKey] = parseScalarFromText(type, inp.value);
            notify();
          });
          valCell.append(inp);
        }
      } else {
        const text = formatLeafDisplay(type, val);
        valCell.append(el('span', {
          class: `plist-val-text is-${type.toLowerCase()}${type === 'Boolean' ? (val ? ' is-true' : ' is-false') : ''}`,
          text,
          title: text,
        }));
      }

      // Column 4 (editable only): + add child / delete
      let actCell = null;
      if (editable) {
        const btns = [];
        if (isContainer) {
          btns.push(el('button', {
            type: 'button',
            class: 'cp-button plist-row-btn',
            text: '+',
            title: type === 'Array' ? 'Add array item' : 'Add dictionary key',
            onclick: () => addEntryTo(val, type, path),
          }));
        }
        if (!isRoot) {
          btns.push(el('button', {
            type: 'button',
            class: 'cp-button danger plist-row-btn',
            text: '×',
            title: `Remove ${rawKey}`,
            onclick: () => {
              if (parentType === 'Array') parent.splice(entryKey, 1);
              else delete parent[entryKey];
              notify();
              render();
            },
          }));
        }
        actCell = el('td', { class: 'plist-act-cell' }, ...btns);
      }

      const tr = el('tr', { class: `plist-row${isRoot ? ' is-root' : ''}${isContainer ? ' is-container' : ''}` }, keyCell, typeCell, valCell, actCell);
      if (isContainer) {
        tr.addEventListener('dblclick', (e) => {
          if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'BUTTON') return;
          if (collapsed.has(path)) collapsed.delete(path);
          else collapsed.add(path);
          render();
        });
      }
      rows.push(tr);

      if (isContainer && !isCollapsed) {
        for (const child of children) {
          pushRow({
            keyLabel: child.rawKey,
            rawKey: child.rawKey,
            val: child.val,
            depth: depth + 1,
            path: child.path,
            parent: val,
            parentType: type,
            entryKey: child.entryKey,
            isRoot: false,
          });
        }
      }
    }

    pushRow({
      keyLabel: rootLabel,
      rawKey: rootLabel,
      val: rootVal,
      depth: 0,
      path: '$',
      parent: null,
      parentType: null,
      entryKey: null,
      isRoot: true,
    });

    tbody.replaceChildren(...rows);
    tableWrap.scrollTop = savedTop;
  }

  function collectContainers(val, path, out) {
    const type = plistTypeOf(val);
    if (type !== 'Dictionary' && type !== 'Array') return;
    out.push(path);
    const entries = type === 'Array' ? val.map((x, i) => [String(i), x]) : Object.entries(val);
    for (const [k, c] of entries) collectContainers(c, `${path}/${k}`, out);
  }

  searchInput.addEventListener('input', render);
  rawCheck.addEventListener('change', () => { rawKeys = rawCheck.checked; render(); });
  expandAllBtn.addEventListener('click', () => { collapsed.clear(); render(); });
  collapseAllBtn.addEventListener('click', () => {
    const all = [];
    collectContainers(rootVal, '$', all);
    for (const p of all) if (p !== '$') collapsed.add(p);
    render();
  });

  render();

  return {
    element: container,
    getValue: () => rootVal,
    toXml: () => plistToXml(rootVal),
    expandAll: () => { collapsed.clear(); render(); },
    collapseAll: () => {
      const all = [];
      collectContainers(rootVal, '$', all);
      for (const p of all) if (p !== '$') collapsed.add(p);
      render();
    },
    render,
  };
}
