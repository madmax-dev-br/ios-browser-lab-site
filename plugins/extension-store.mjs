// The extension store: a modal that lists the ready-made extensions and adds one to the page in one click (as the Android lab's src/extension-store.js). Its catalog is
// the examples section of the extensions documentation (plugins.html#examples), read when the store opens: each <h3 id="ex-…"> with its description, its code block and
// its picture is one entry, so the store and the documentation can never disagree. Adding goes through the Extensions panel's own save (plugins-panel.mjs `save`:
// validated, stored, started by the host as if saved in the dialog). An entry marked `data-store-setup` names things of the user's app (a field path, a class) that must
// be edited first: it is added switched off and opens in the editor. Nothing is fetched but the documentation page of this same site.

export const CATALOG_URL = './plugins.html';
export const CATEGORY_LABELS = { screen: 'Screen', find: 'Find components', data: 'Console and network', state: 'App state', tools: 'Page tools', change: 'Change and debug' };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Text of an HTML fragment of the documentation: tags dropped, entities decoded, whitespace collapsed. */
export function htmlText(html, { keepSpace = false } = {}) {
  const text = String(html ?? '').replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] === '#') { const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10); return Number.isFinite(code) ? String.fromCodePoint(code) : all; }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
  return keepSpace ? text : text.replace(/\s+/g, ' ').trim();
}
const attr = (tag, name) => { const match = new RegExp(`\\s${name}(?:="([^"]*)")?(?=[\\s>/])`).exec(tag); return match ? (match[1] ?? '') : null; };

/**
 * The catalog in the documentation's HTML: [{ id, name, description, category, setup, code, image, doc }]. `base` resolves the picture and the documentation link.
 * Pure (string parsing of the page's fixed structure): tested on the real plugins.html. The documentation numbers its examples ("1. …"); the store drops the number.
 */
export function parseCatalog(html, base = CATALOG_URL) {
  const source = String(html ?? ''), start = source.search(/<section id="examples"/); if (start < 0) return [];
  const end = source.indexOf('</section>', start), section = source.slice(start, end < 0 ? undefined : end);
  const heads = [...section.matchAll(/<h3 id="(ex-[\w-]+)"([^>]*)>([\s\S]*?)<\/h3>/g)], entries = [];
  const resolve = (path) => { try { return new URL(path, new URL(base, globalThis.location?.href ?? 'https://lab.invalid/')).href; } catch { return path; } };
  heads.forEach((head, index) => {
    const body = section.slice(head.index + head[0].length, heads[index + 1]?.index ?? section.length);
    const code = /<div class="code"[^>]*><pre><code>([\s\S]*?)<\/code><\/pre><\/div>/.exec(body); if (!code) return;
    const description = /<p>([\s\S]*?)<\/p>/.exec(body.slice(0, code.index)), image = /<img\s[^>]*>/.exec(body), tag = `<h3${head[2]}>`;
    const src = image ? attr(image[0], 'src') : null, category = attr(tag, 'data-store-category');
    entries.push({
      id: head[1], name: htmlText(head[3]).replace(/^\d+\.\s+/, ''), description: description ? htmlText(description[1]) : '', category: CATEGORY_LABELS[category] ? category : 'tools',
      setup: attr(tag, 'data-store-setup') !== null, code: htmlText(code[1], { keepSpace: true }).replace(/\s+$/, '') + '\n', image: src ? resolve(src) : null, doc: resolve(`#${head[1]}`),
    });
  });
  return entries;
}

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
/** The entries whose name, description or category match `query` (words, any order) and the category `category` ('all' for every one). */
export function filterCatalog(entries, query = '', category = 'all') {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => (category === 'all' || entry.category === category)
    && words.every((word) => `${entry.name} ${entry.description} ${CATEGORY_LABELS[entry.category] ?? ''}`.toLowerCase().includes(word)));
}

/**
 * modals: the page's modal host (lib/lab-modal.js). panel: the Extensions panel (plugins-panel.mjs: list, save, open). onAdded(plugin): after an extension is added
 * switched on (the page opens its output). fetchText(url) -> the documentation's HTML. Returns { open(opener), load() }.
 */
export function createExtensionStore({ modals, panel, onAdded = () => {}, fetchText = (url) => fetch(url).then((response) => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.text(); }), doc = globalThis.document, url = CATALOG_URL }) {
  let catalog = null, loading = null;
  const el = (tag, className, text) => { const node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const load = () => catalog ? Promise.resolve(catalog) : (loading ??= fetchText(url).then((html) => { catalog = parseCatalog(html, url); loading = null; return catalog; }, (error) => { loading = null; throw error; }));
  const installed = (entry) => panel.list().find((plugin) => same(plugin.name, entry.name)) ?? null;

  function open(opener = doc.activeElement) {
    const S = { query: '', category: 'all', shown: new Set() };
    const root = el('div', 'xs'), head = el('div', 'xs-head'), search = el('input', 'xs-search'), chips = el('div', 'xs-chips'), note = el('p', 'xs-note'), grid = el('div', 'xs-grid'), status = el('p', 'xs-status');
    search.type = 'search'; search.placeholder = 'Search extensions'; search.setAttribute('aria-label', 'Search extensions'); search.spellcheck = false; search.autocomplete = 'off';
    chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Category');
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    note.append('Each extension is JavaScript that runs in its own Worker with this page\'s origin, and only does what its code says: read it with ', el('b', '', 'Code'), ' before adding. Added extensions are listed in Controls › Extensions, where you edit, turn off or remove them. ');
    const docs = el('a', '', 'How to write your own'); docs.href = 'plugins.html'; docs.target = '_blank'; docs.rel = 'noopener'; note.append(docs, '.');
    head.append(search, chips); root.append(head, note, grid, status);
    const modal = modals.open({ title: 'Extension store', size: 'large', content: root, label: 'extensions', onClose: () => opener?.focus?.() });
    modal.element.querySelector('.lab-modal')?.classList.add('xs-modal');

    function chip(id, text) {
      const node = el('button', 'xs-chip', text); node.type = 'button'; node.setAttribute('aria-pressed', String(S.category === id));
      node.addEventListener('click', () => { S.category = id; renderChips(); render(); }); return node;
    }
    function renderChips() { chips.replaceChildren(chip('all', 'All'), ...Object.entries(CATEGORY_LABELS).filter(([id]) => catalog?.some((entry) => entry.category === id)).map(([id, text]) => chip(id, text))); }
    function add(entry) {
      try {
        const { plugin } = panel.save({ name: entry.name, code: entry.code, enabled: !entry.setup });
        status.textContent = entry.setup ? `Added "${entry.name}" switched off: edit it for your app, then turn it on.` : `Added "${entry.name}", switched on: while an app runs, its output is in the Extensions panel below the device.`;
        if (entry.setup) { modal.close(); panel.open(plugin, opener); return; }
        onAdded(plugin); render(); grid.querySelector(`[data-entry="${entry.id}"] .xs-add`)?.focus();
      } catch (error) { status.textContent = `Could not add "${entry.name}": ${error.message}`; }
    }
    function card(entry) {
      const item = el('article', 'xs-card'), have = installed(entry); item.dataset.entry = entry.id; item.dataset.category = entry.category;
      if (entry.image) { const image = el('img', 'xs-shot'); image.src = entry.image; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; item.append(image); }
      else item.append(el('div', 'xs-shot xs-noshot', '{ }'));
      const body = el('div', 'xs-body'), title = el('h3', 'xs-name', entry.name), tags = el('div', 'xs-tags');
      tags.append(el('span', 'xs-tag', CATEGORY_LABELS[entry.category]));
      if (entry.setup) { const tag = el('span', 'xs-tag xs-setup', 'needs setup'); tag.title = 'Names things of your app (a field path, a class): it is added switched off and opens in the editor'; tags.append(tag); }
      body.append(title, tags, el('p', 'xs-desc', entry.description));
      const actions = el('div', 'xs-actions'), addButton = el('button', 'cp-button xs-add');
      addButton.type = 'button';
      if (have) { addButton.textContent = 'Added ✓'; addButton.setAttribute('aria-label', `${entry.name} is added: open it in the editor`); addButton.title = 'Already in Controls › Extensions: open it in the editor'; addButton.addEventListener('click', () => { modal.close(); panel.open(installed(entry) ?? have, opener); }); }
      else { addButton.classList.add('primary'); addButton.textContent = entry.setup ? 'Add and edit' : 'Add'; addButton.setAttribute('aria-label', `Add ${entry.name}`); addButton.addEventListener('click', () => add(entry)); }
      const codeButton = el('button', 'cp-button xs-code-toggle', 'Code'); codeButton.type = 'button'; codeButton.setAttribute('aria-expanded', String(S.shown.has(entry.id)));
      const more = el('a', 'xs-doc', 'Docs'); more.href = entry.doc; more.target = '_blank'; more.rel = 'noopener'; more.setAttribute('aria-label', `${entry.name} in the documentation`);
      actions.append(addButton, codeButton, more); body.append(actions);
      const pre = el('pre', 'xs-code', entry.code); pre.hidden = !S.shown.has(entry.id); body.append(pre);
      codeButton.addEventListener('click', () => { const show = pre.hidden; pre.hidden = !show; codeButton.setAttribute('aria-expanded', String(show)); if (show) S.shown.add(entry.id); else S.shown.delete(entry.id); });
      item.append(body); return item;
    }
    function render() {
      if (!catalog) return;
      const list = filterCatalog(catalog, S.query, S.category);
      grid.replaceChildren(...list.map(card));
      if (!list.length) grid.append(el('p', 'xs-empty', 'No extension matches.'));
    }
    search.addEventListener('input', () => { S.query = search.value; render(); });
    grid.append(el('p', 'xs-empty', 'Loading the catalog…'));
    load().then(() => { renderChips(); render(); search.focus(); }, (error) => {
      grid.replaceChildren(el('p', 'xs-empty', `The catalog could not be read (${error.message}). The same extensions are in the documentation: `));
      const link = el('a', '', 'plugins.html#examples'); link.href = 'plugins.html#examples'; link.target = '_blank'; link.rel = 'noopener'; grid.lastChild.append(link);
    });
    return modal;
  }
  return { open, load };
}
