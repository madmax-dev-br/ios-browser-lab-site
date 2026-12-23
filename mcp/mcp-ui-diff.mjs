// Compact UI ref tracking and incremental tree diffing for MCP agent tools (DOM-free, no process.*).
// Gives layout_bounds elements stable short refs (e1, e2, ...) keyed by element.key and emits compact +/-/~ diffs between calls.

const textList = (element) => [
  ...(element?.texts ?? []),
  ...(element?.editableText != null ? [element.editableText] : []),
  ...(element?.contentDescriptions ?? []),
].filter((value) => value !== null && value !== undefined && String(value) !== '').map(String);

const primaryLabel = (element) => {
  if (element?.editableText != null && String(element.editableText) !== '') return String(element.editableText);
  if (Array.isArray(element?.texts) && element.texts.length) return element.texts.map(String).join(' ');
  if (Array.isArray(element?.contentDescriptions) && element.contentDescriptions.length) return element.contentDescriptions.map(String).join(' ');
  return '';
};

const hasAction = (element, name) => Array.isArray(element?.actions) && element.actions.some((action) => (typeof action === 'string' ? action : action?.name) === name);
const isClickable = (element) => hasAction(element, 'OnClick') || element?.clickable === true || element?.kind === 'button' || element?.role === 'button';
const isEditable = (element) => hasAction(element, 'SetText') || element?.editableText != null || element?.editable === true || element?.kind === 'textField';
const isScrollable = (element) => hasAction(element, 'ScrollBy') || element?.scrollable === true || element?.kind === 'scroll';

const escapeText = (value) => String(value).replace(/\s+/g, ' ').trim().slice(0, 120);

const elementSignature = (element) => JSON.stringify({
  name: element?.name ?? '',
  role: element?.role ?? element?.kind ?? element?.type ?? '',
  label: primaryLabel(element),
  tag: element?.testTag ?? '',
  actions: (element?.actions ?? []).map((a) => (typeof a === 'string' ? a : a?.name ?? '')).sort(),
  enabled: element?.enabled !== false,
  checked: element?.checked ?? null,
  selected: element?.selected ?? null,
});

function formatCompactItem(ref, element, { includeBounds = false } = {}) {
  const parts = [ref];
  const role = element?.role || element?.name || element?.kind || element?.type || '';
  if (role) parts.push(`[${role}]`);
  const label = escapeText(primaryLabel(element));
  if (label) parts.push(`"${label}"`);
  if (element?.testTag) parts.push(`tag=${element.testTag}`);
  const flags = [];
  if (isClickable(element)) flags.push('clickable');
  if (isEditable(element)) flags.push('editable');
  if (isScrollable(element)) flags.push('scrollable');
  if (element?.enabled === false) flags.push('disabled');
  if (element?.checked === true) flags.push('checked');
  if (element?.selected === true) flags.push('selected');
  if (flags.length) parts.push(flags.join(','));
  if (includeBounds && element?.bounds) {
    const b = element.bounds;
    parts.push(`@${Math.round(b.left)},${Math.round(b.top)}-${Math.round(b.right)},${Math.round(b.bottom)}`);
  }
  return parts.join(' ');
}

/** Matches an element against a compact selector: { ref, key, text, exact_text, test_tag, role, clickable, scrollable, editable, enabled }. */
export function matchesElementSelector(element, selector, resolveRef = null) {
  if (!selector || typeof selector !== 'object') return true;
  if (selector.ref) {
    const targetKey = resolveRef ? resolveRef(selector.ref) : null;
    if (!targetKey || element?.key !== targetKey) return false;
  }
  if (selector.key && element?.key !== String(selector.key)) return false;
  if (selector.test_tag !== undefined && selector.test_tag !== null && element?.testTag !== String(selector.test_tag)) return false;
  if (selector.role !== undefined && selector.role !== null) {
    const wantRole = String(selector.role).toLowerCase();
    const candidates = [element?.role, element?.name, element?.kind, element?.type].filter(Boolean).map((v) => String(v).toLowerCase());
    if (!candidates.includes(wantRole)) return false;
  }
  if (selector.exact_text !== undefined && selector.exact_text !== null) {
    const want = String(selector.exact_text);
    if (!textList(element).some((value) => value === want)) return false;
  }
  if (selector.text !== undefined && selector.text !== null) {
    const want = String(selector.text).toLowerCase();
    if (!textList(element).some((value) => value.toLowerCase().includes(want))) return false;
  }
  if (selector.clickable === true && !isClickable(element)) return false;
  if (selector.clickable === false && isClickable(element)) return false;
  if (selector.scrollable === true && !isScrollable(element)) return false;
  if (selector.scrollable === false && isScrollable(element)) return false;
  if (selector.editable === true && !isEditable(element)) return false;
  if (selector.editable === false && isEditable(element)) return false;
  if (selector.enabled === true && element?.enabled === false) return false;
  if (selector.enabled === false && element?.enabled !== false) return false;
  return true;
}

/** Tracks stable short refs (e1, e2, ...) and computes incremental +/-/~ UI diffs across actions. */
export function createUiDiffTracker() {
  const keyToRef = new Map();
  const refToKey = new Map();
  let nextId = 1;
  let baseline = null; // Map<key, { ref, sig, label, line, element }>

  const ensureRef = (key) => {
    const k = String(key ?? '');
    if (!k) return `e${nextId++}`;
    let ref = keyToRef.get(k);
    if (!ref) {
      ref = `e${nextId++}`;
      keyToRef.set(k, ref);
      refToKey.set(ref, k);
    }
    return ref;
  };

  const resolve = (ref) => {
    if (typeof ref !== 'string') return null;
    return refToKey.get(ref.trim()) ?? null;
  };

  const buildMap = (elements, includeBounds = false) => {
    const map = new Map();
    for (const element of elements ?? []) {
      const key = String(element?.key ?? '');
      if (!key) continue;
      const ref = ensureRef(key);
      map.set(key, {
        ref,
        key,
        sig: elementSignature(element),
        label: primaryLabel(element),
        line: formatCompactItem(ref, element, { includeBounds }),
        element,
      });
    }
    return map;
  };

  return {
    resolve,
    reset() {
      keyToRef.clear();
      refToKey.clear();
      nextId = 1;
      baseline = null;
    },
    snapshot(elements, { includeBounds = false, filter = null, limit = 200 } = {}) {
      const current = buildMap(elements, includeBounds);
      baseline = current;
      const entries = [...current.values()].filter((entry) => !filter || matchesElementSelector(entry.element, filter, resolve));
      const shown = entries.slice(0, Math.max(1, limit));
      return {
        count: current.size,
        matched: entries.length,
        shown: shown.length,
        lines: shown.map((entry) => entry.line),
        items: shown.map((entry) => ({
          ref: entry.ref,
          key: entry.key,
          name: entry.element?.name ?? null,
          role: entry.element?.role ?? entry.element?.kind ?? null,
          text: entry.label || null,
          testTag: entry.element?.testTag ?? null,
          ...(Array.isArray(entry.element?.actions) && entry.element.actions.length ? { actions: entry.element.actions } : {}),
          ...(includeBounds && entry.element?.bounds ? { bounds: entry.element.bounds } : {}),
        })),
      };
    },
    diff(elements, { includeBounds = false, maxLines = 80 } = {}) {
      const current = buildMap(elements, includeBounds);
      if (!baseline) {
        baseline = current;
        return { hasBaseline: false, added: current.size, removed: 0, changed: 0, unchanged: 0, lines: [], summary: `${current.size} elements indexed (call ui_tree to list them)` };
      }
      const added = [], removed = [], changed = [];
      let unchanged = 0;
      for (const [key, entry] of current) {
        const prev = baseline.get(key);
        if (!prev) added.push(`+ ${entry.line}`);
        else if (prev.sig !== entry.sig) {
          const prevLabel = escapeText(prev.label), curLabel = escapeText(entry.label);
          if (prevLabel !== curLabel) changed.push(`~ ${entry.ref} "${prevLabel}" -> "${curLabel}"${entry.element?.testTag ? ` tag=${entry.element.testTag}` : ''}`);
          else changed.push(`~ ${entry.line}`);
        } else unchanged++;
      }
      for (const [key, prev] of baseline) {
        if (!current.has(key)) removed.push(`- ${prev.line}`);
      }
      baseline = current;
      const lines = [...changed, ...added, ...removed].slice(0, maxLines);
      const totalChanges = added.length + removed.length + changed.length;
      const summary = totalChanges === 0 ? 'no UI changes' : `+${added.length} -${removed.length} ~${changed.length}`;
      return { hasBaseline: true, added: added.length, removed: removed.length, changed: changed.length, unchanged, lines, summary };
    },
  };
}
