// The "Your extensions" section of Controls › Extensions and the "Extensions" output panel in the bottom dock (the page says extensions; the code keeps
// the name plugin, as the Android lab)
// (matching apk-browser-lab's src/plugins-panel.js contracts).
// Lists plugins one line each (switch, name, status; expandable details; Edit / Duplicate / Move / Remove menu;
// Export / Import JSON; Plugin power selector) and manages the #pl-dialog code editor modal (with template picker)
// and the #plugins-output bottom dock cards (Refresh, Expand, Stop, Restart, console/error drawers, lab.button).

import { RENDER_MS } from './plugin-host.mjs?b=5e5f6b6e0584aeecae885753845cfd8b3c234804';
import { syncButtons, buttonItems } from './plugin-buttons.mjs?b=5e5f6b6e0584aeecae885753845cfd8b3c234804';
import { POWER, POWER_NOTES, loadPower, savePower, sanitizePower } from './plugin-power.mjs?b=5e5f6b6e0584aeecae885753845cfd8b3c234804';
import { MAX_PLUGINS, PLUGIN_TEMPLATES, normalizePlugin, validatePlugin, loadPlugins, savePlugins, blankPlugin } from './plugin-store.mjs?b=5e5f6b6e0584aeecae885753845cfd8b3c234804';
import { createCodeEditor, editKey } from '../lib/code-editor.js?b=5e5f6b6e0584aeecae885753845cfd8b3c234804';
import { listRow, detailList } from '../lib/list-rows.js?b=5e5f6b6e0584aeecae885753845cfd8b3c234804';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const STATUS_LABEL = { rodando: 'running', iniciando: 'starting', parado: 'stopped', erro: 'error' };
const pad = (value) => String(value).padStart(2, '0');
const stamp = (date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The code editor's keys (lib/code-editor.js editKey). */
export const editorKey = (textarea, event) => editKey(textarea, event);

/** DOM of one output block (text only, never raw HTML). */
export function renderBlock(doc, block) {
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  if (block.kind === 'text') return el('pre', 'po-text', block.text);
  if (block.kind === 'json') return el('pre', 'po-json', block.text);
  if (block.kind === 'kv') {
    const dl = el('dl', 'po-kv');
    for (const [key, value] of block.entries) dl.append(el('dt', '', key), el('dd', '', value));
    return dl;
  }
  if (block.kind === 'table') {
    const wrap = el('div', 'po-table-wrap');
    const table = el('table', 'po-table');
    const head = el('thead');
    const row = el('tr');
    const body = el('tbody');
    for (const column of block.columns) row.append(el('th', '', column));
    head.append(row);
    for (const cells of block.rows) {
      const tr = el('tr');
      for (const cell of cells) tr.append(el('td', '', cell));
      body.append(tr);
    }
    if (!block.rows.length) {
      const tr = el('tr');
      const td = el('td', 'po-empty', 'No rows.');
      td.setAttribute('colspan', String(Math.max(1, block.columns.length)));
      tr.append(td);
      body.append(tr);
    }
    table.append(head, body);
    wrap.append(table);
    return wrap;
  }
  if (block.kind === 'image') {
    const figure = el('figure', 'po-image');
    const image = el('img');
    image.alt = block.caption || 'Extension image';
    image.decoding = 'async';
    image.src = imageURL(block.blob);
    if (block.width) image.width = block.width;
    if (block.height) image.height = block.height;
    figure.append(image);
    if (block.caption) figure.append(el('figcaption', '', block.caption));
    return figure;
  }
  return el('pre', 'po-text', '');
}

const imageURLs = new Map();
function imageURL(blob) {
  let url = imageURLs.get(blob);
  if (!url) {
    url = URL.createObjectURL(blob);
    imageURLs.set(blob, url);
  }
  return url;
}
export function releaseImages(liveBlobs) {
  for (const [blob, url] of imageURLs) {
    if (!liveBlobs.has(blob)) {
      URL.revokeObjectURL(url);
      imageURLs.delete(blob);
    }
  }
}

const POWER_HELP = 'Extensions read at low priority: never during an operation or a VM event, never right after a tap.';

/** Formats Worker serving numbers for the Controls › Extensions › Plugins › Advanced stats line. */
export function powerStatsText(status) {
  if (!status) return '';
  const stats = status.stats ?? {};
  const name = POWER[sanitizePower(status.level)].label;
  const round = (value) => Math.round((Number(value) || 0) * 10) / 10;
  if (!stats.served && !stats.deferred && !stats.rejected) return `Extension power ${name}: no extension query yet.`;
  return `Extension power ${name}: ${stats.served} served${stats.batches ? ` (${stats.batches} batches of ${stats.batched} queries)` : ''}, ${round((stats.ms ?? 0) / 1000)} s of VM time, ${stats.deferred} deferred, ${stats.rejected} rejected, longest ${round(stats.maxMs)} ms${stats.queued ? `, ${stats.queued} waiting` : ''}.`;
}

export function createPluginsPanel({
  $,
  host,
  save = download,
  outputRoot = $('plugins-output'),
  toolbarRoot = null,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  now = () => performance.now(),
  modals = null,
  onPower = () => {},
}) {
  const S = {
    plugins: loadPlugins(),
    editing: null,
    opener: null,
    submitted: false,
    dirty: new Set(),
    timer: null,
    lastRender: -Infinity,
    cards: new Map(),
    open: new Set(),
    expanded: new Set(),
  };
  const doc = outputRoot?.ownerDocument ?? globalThis.document;
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, className, label, onClick) => {
    const node = el('button', `cp-button ${className}`, text);
    node.type = 'button';
    if (label) node.setAttribute('aria-label', label);
    node.addEventListener('click', onClick);
    return node;
  };
  const clickButton = (pluginId, btnId) => {
    host.clickButton?.(pluginId, btnId)?.then?.(() => schedule(pluginId), () => schedule(pluginId));
    schedule(pluginId);
  };
  const buttonGroup = (label) => {
    const group = el('div', 'pb-row');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    group.hidden = true;
    return group;
  };
  function renderToolbar() {
    if (toolbarRoot) {
      syncButtons(toolbarRoot, S.plugins.flatMap((plugin) => buttonItems(plugin, host.get(plugin.id), 'toolbar')), { onClick: clickButton, toolbar: true });
    }
  }
  const statusOf = (plugin) => {
    const live = host.get(plugin.id);
    return live
      ? { status: live.status, reason: live.reason, errors: live.errorCount, badge: live.output?.badge ?? '' }
      : { status: 'parado', reason: plugin.enabled ? '' : 'off', errors: 0, badge: '' };
  };

  // ---- Controls › Extensions › Plugins list ---------------------------------------------------------------------------
  function meta(plugin) {
    const { status, reason, errors } = statusOf(plugin);
    const text = !plugin.enabled && status === 'parado'
      ? 'off'
      : errors && status !== 'erro'
        ? `${STATUS_LABEL[status] ?? status}, ${errors} ${errors === 1 ? 'error' : 'errors'}`
        : STATUS_LABEL[status] ?? status;
    return [text, status === 'erro' ? 'error' : status === 'rodando' ? 'ok' : '', reason];
  }

  function details(plugin) {
    const { status, reason, errors } = statusOf(plugin);
    const lines = (plugin.code.match(/\n/g)?.length ?? 0) + 1;
    const fixed = typeof plugin.height === 'number';
    const nodes = [detailList(doc, [
      ['State', `${STATUS_LABEL[status] ?? status}${reason && status !== 'rodando' ? `: ${reason}` : ''}${errors ? `, ${errors} ${errors === 1 ? 'error' : 'errors'}` : ''}`],
      ['Runs for', plugin.packageFilter ? `bundle ${plugin.packageFilter}` : 'any app'],
      ['Code', `${lines} ${lines === 1 ? 'line' : 'lines'}`],
      ['Output', `${plugin.updates === 'manual' ? 'manual updates' : 'automatic updates'}, ${fixed ? `${plugin.height} px blocks` : plugin.height === 'auto' ? 'full-height blocks' : 'blocks up to 320 px'}`],
    ])];
    const last = host.get(plugin.id)?.errors?.at?.(-1);
    if (last) {
      const note = el('p', 'lr-problem', `${last.phase}: ${String(last.message ?? '').split('\n')[0].slice(0, 300)}`);
      note.dataset.state = 'error';
      nodes.push(note);
    }
    const edit = el('button', 'cp-button lr-edit', 'Edit extension');
    edit.type = 'button';
    edit.addEventListener('click', (event) => openDialog(plugin, event.currentTarget));
    nodes.push(edit);
    return nodes;
  }

  function updateMeta() {
    const listNode = $('pl-list');
    if (listNode) {
      [...listNode.children].forEach((li, index) => {
        const plugin = S.plugins[index];
        if (!plugin) return;
        const [text, state, reason] = meta(plugin);
        const info = li.querySelector('.em-meta');
        if (info) {
          info.textContent = text;
          info.dataset.state = state;
          info.title = reason || '';
        }
        li.dataset.state = state;
        syncButtons(li.querySelector('.pb-row'), buttonItems(plugin, host.get(plugin.id), 'plugin'), { onClick: clickButton });
      });
      listNode.hidden = !S.plugins.length;
    }
    renderToolbar();
    const runningCount = host.runningCount;
    const summary = $('pl-summary');
    if (summary) summary.textContent = S.plugins.length ? `${S.plugins.length} · ${runningCount} running` : '0';
    const status = $('pl-status');
    if (status) {
      status.textContent = !S.plugins.length
        ? 'No extensions yet. An extension is a short script that inspects live ViewModels, Swift stores, screen elements, console logs and network requests and shows what it finds in the Extensions panel below the device. Browse the store for ready-made ones.'
        : runningCount
          ? 'The output of the running extensions is in the Extensions panel below the device.'
          : '';
      status.dataset.empty = String(!S.plugins.length);
    }
    const exportBtn = $('pl-export');
    if (exportBtn) exportBtn.disabled = !S.plugins.length;
    if (outputRoot) {
      outputRoot.hidden = !S.plugins.length;
      const count = outputRoot.querySelector('.po-count');
      if (count) count.textContent = `${runningCount} running`;
    }
  }

  function renderList() {
    const listNode = $('pl-list');
    if (listNode) {
      listNode.replaceChildren(...S.plugins.map((plugin, index) => {
        const n = index + 1;
        const label = `extension ${n}: ${plugin.name}`;
        const info = el('span', 'lr-state em-meta');
        info.setAttribute('role', 'status');
        const li = listRow({
          doc,
          key: `pl-${plugin.id}`,
          label,
          switchLabel: `Turn on ${label}`,
          checked: plugin.enabled,
          onToggle: (on) => { plugin.enabled = on; changed(); },
          main: [
            el('b', 'lr-text pl-name', plugin.name),
            ...(plugin.packageFilter ? [el('span', 'lr-sub pl-package', `only ${plugin.packageFilter}`)] : []),
          ],
          trail: [info],
          expanded: S.expanded.has(plugin.id),
          onExpand: (open) => { if (open) S.expanded.add(plugin.id); else S.expanded.delete(plugin.id); },
          details: () => details(plugin),
          menu: () => [
            { label: 'Edit…', run: () => openDialog(plugin, li.querySelector('.lr-more')) },
            { label: 'Duplicate', run: () => duplicate(index), disabled: S.plugins.length >= MAX_PLUGINS },
            { label: 'Move up', run: () => move(index, -1), disabled: index === 0 },
            { label: 'Move down', run: () => move(index, 1), disabled: index === S.plugins.length - 1 },
            { label: 'Remove', danger: true, run: () => removeAt(index) },
          ],
        });
        li.classList.add('pl-row');
        li.append(buttonGroup(`Buttons of extension ${plugin.name}`));
        return li;
      }));
    }
    updateMeta();
  }

  function removeAt(index) {
    const plugin = S.plugins[index];
    if (!plugin) return;
    if (globalThis.confirm && !globalThis.confirm(`Remove the extension "${plugin.name}"?`)) return;
    S.plugins.splice(index, 1);
    S.expanded.delete(plugin.id);
    changed();
    ($('pl-list')?.children[Math.min(index, S.plugins.length - 1)]?.querySelector('.lr-main') ?? $('pl-add'))?.focus?.();
  }

  function move(index, by) {
    const to = index + by;
    if (to < 0 || to >= S.plugins.length) return;
    const [item] = S.plugins.splice(index, 1);
    S.plugins.splice(to, 0, item);
    changed();
    $('pl-list')?.children[to]?.querySelector('.lr-more')?.focus?.();
  }

  function duplicate(index) {
    if (S.plugins.length >= MAX_PLUGINS) return;
    const source = S.plugins[index];
    const copy = normalizePlugin({ ...source, id: undefined, name: `${source.name} (copy)`, enabled: false });
    S.plugins.splice(index + 1, 0, copy);
    changed();
    $('pl-list')?.children[index + 1]?.querySelector('.lr-main')?.focus?.();
  }

  function changed() {
    savePlugins(S.plugins);
    host.setPlugins(S.plugins);
    renderList();
    renderOutput(true);
  }

  // ---- Add / Edit Plugin dialog ---------------------------------------------------------------------------------------
  const codeEditor = $('pl-code') ? createCodeEditor({ $, id: 'pl-code', language: 'js', label: 'code', onChange: () => showErrors() }) : null;

  function showErrors() {
    const { errors } = validatePlugin({ name: $('pl-name')?.value ?? '', code: codeEditor?.value ?? '' });
    for (const field of ['name', 'code']) {
      const node = $(`pl-err-${field}`);
      if (!node) continue;
      const list = S.submitted ? errors.filter((error) => error.field === field) : [];
      node.textContent = list.map((error) => error.message).join(' ');
      node.hidden = !node.textContent;
    }
    return errors;
  }

  function showPackage(filter) {
    S.packageFilter = String(filter ?? '');
    const note = $('pl-package-note');
    if (!note) return;
    note.hidden = !S.packageFilter;
    const text = $('pl-package-text');
    if (text) text.textContent = S.packageFilter ? `This extension only runs when the open bundle id is ${S.packageFilter}.` : '';
  }
  $('pl-package-clear')?.addEventListener('click', () => { showPackage(''); $('pl-name')?.focus?.(); });

  // Starter template picker inside #pl-dialog
  const templateSelect = $('pl-template');
  if (templateSelect) {
    templateSelect.replaceChildren(
      ...PLUGIN_TEMPLATES.map((tpl) => {
        const opt = doc.createElement('option');
        opt.value = tpl.id;
        opt.textContent = tpl.name;
        return opt;
      }),
    );
    templateSelect.addEventListener('change', () => {
      const tpl = PLUGIN_TEMPLATES.find((t) => t.id === templateSelect.value);
      if (!tpl) return;
      if (!$('pl-name').value.trim() || PLUGIN_TEMPLATES.some((t) => t.name === $('pl-name').value.trim()) || ['New plugin', 'New extension'].includes($('pl-name').value.trim())) {
        $('pl-name').value = tpl.id === 'blank' ? 'New extension' : tpl.name;
      }
      codeEditor?.setValue(tpl.code, { silent: false });
      showErrors();
    });
  }

  function openDialog(plugin, opener, draft = null) {
    if (!$('pl-dialog')) return;
    S.editing = plugin ? plugin.id : null;
    S.opener = opener ?? doc.activeElement;
    S.submitted = false;
    const data = plugin ?? draft ?? blankPlugin();
    $('pl-dialog-title').textContent = plugin ? 'Edit extension' : 'Add extension';
    $('pl-name').value = data.name;
    showPackage(data.packageFilter ?? '');
    if (templateSelect) {
      templateSelect.closest?.('.pl-template-field')?.toggleAttribute?.('hidden', !!plugin);
      templateSelect.value = PLUGIN_TEMPLATES.find((t) => t.code === data.code)?.id ?? 'blank';
    }
    codeEditor?.setValue(data.code, { silent: true });
    S.draft = data;
    showErrors();
    const fixed = typeof data.height === 'number';
    $('pl-updates').value = data.updates === 'manual' ? 'manual' : 'auto';
    $('pl-height').value = fixed ? 'fixed' : (data.height ?? 'wrap');
    $('pl-height-px').value = String(fixed ? data.height : 240);
    $('pl-height-px').hidden = !fixed;
    $('pl-dialog').hidden = false;
    doc.body?.classList?.add('em-modal-open');
    for (const node of doc.querySelectorAll?.('main, header') ?? []) node.inert = true;
    codeEditor?.refresh();
    $('pl-code')?.focus?.();
  }

  function closeDialog() {
    if (!$('pl-dialog') || $('pl-dialog').hidden) return;
    $('pl-dialog').hidden = true;
    doc.body?.classList?.remove('em-modal-open');
    for (const node of doc.querySelectorAll?.('main, header') ?? []) node.inert = false;
    const opener = S.opener;
    S.editing = null;
    S.opener = null;
    S.draft = null;
    if (opener?.isConnected) opener.focus();
    else $('pl-add')?.focus?.();
  }

  function submit(event) {
    event?.preventDefault?.();
    S.submitted = true;
    if (showErrors().length) {
      (validatePlugin({ name: $('pl-name').value, code: '' }).errors.some((e) => e.field === 'name') ? $('pl-name') : $('pl-code'))?.focus?.();
      return;
    }
    const at = S.plugins.findIndex((item) => item.id === S.editing);
    const base = at >= 0 ? S.plugins[at] : S.draft;
    const plugin = normalizePlugin({
      ...base,
      name: $('pl-name').value,
      packageFilter: S.packageFilter,
      code: codeEditor.value,
      updates: $('pl-updates').value,
      height: $('pl-height').value === 'fixed' ? Number($('pl-height-px').value) || 240 : $('pl-height').value,
    });
    if (at >= 0) S.plugins[at] = plugin;
    else {
      if (S.plugins.length >= MAX_PLUGINS) {
        $('pl-err-code').textContent = `At most ${MAX_PLUGINS} extensions.`;
        $('pl-err-code').hidden = false;
        return;
      }
      S.plugins.push(plugin);
    }
    closeDialog();
    changed();
    if (outputRoot && plugin.enabled) {
      outputRoot.hidden = false;
      outputRoot.open = true;
    }
  }

  $('pl-dialog')?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeDialog(); return; }
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const items = [...$('pl-dialog').querySelectorAll(FOCUSABLE)].filter((node) => !node.hidden && node.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  $('pl-dialog')?.addEventListener('mousedown', (event) => { if (event.target === $('pl-dialog')) event.preventDefault(); });
  $('pl-form')?.addEventListener('submit', submit);
  $('pl-height')?.addEventListener('change', () => { $('pl-height-px').hidden = $('pl-height').value !== 'fixed'; });
  $('pl-cancel')?.addEventListener('click', closeDialog);
  $('pl-close')?.addEventListener('click', closeDialog);
  $('pl-name')?.addEventListener('input', showErrors);

  // ---- Section buttons: Add, Export, Import ---------------------------------------------------------------------------
  $('pl-add')?.addEventListener('click', (event) => {
    if (S.plugins.length >= MAX_PLUGINS) {
      $('pl-status').textContent = `At most ${MAX_PLUGINS} extensions.`;
      return;
    }
    openDialog(null, event.currentTarget, blankPlugin());
  });

  $('pl-export')?.addEventListener('click', () => {
    if (!S.plugins.length) return;
    // the format keeps its name (files exported before the rename import unchanged); only the file name says extensions
    const payload = { format: 'ios-lab-plugins', version: 1, exportedAt: new Date().toISOString(), plugins: S.plugins };
    save(`ios-lab-extensions-${stamp(new Date())}.json`, JSON.stringify(payload, null, 2), 'application/json');
    if ($('pl-status')) $('pl-status').textContent = `Exported ${S.plugins.length} extension${S.plugins.length === 1 ? '' : 's'}.`;
  });

  $('pl-import')?.addEventListener('click', () => $('pl-import-file')?.click());
  $('pl-import-file')?.addEventListener('change', async () => {
    const file = $('pl-import-file').files?.[0];
    $('pl-import-file').value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.plugins) ? parsed.plugins : null;
      if (!items || !items.length) throw new Error('no extensions (plugins array) found in the JSON file');
      for (const [i, item] of items.entries()) {
        const { errors } = validatePlugin(item ?? {});
        if (errors.length) throw new Error(`extension #${i + 1}: ${errors[0].message}`);
      }
      upsert(items);
      if ($('pl-status')) $('pl-status').textContent = `Imported ${items.length} extension${items.length === 1 ? '' : 's'}.`;
    } catch (error) {
      if ($('pl-status')) $('pl-status').textContent = `Could not import extensions: ${error?.message ?? error}`;
    }
  });

  // ---- Output cards in #plugins-output bottom dock --------------------------------------------------------------------
  const REFRESH_WAIT_MS = 5000;
  const REFRESH_MIN_MS = 350;

  function setLoading(entry, on) {
    entry.refresh.classList.toggle('is-loading', on);
    entry.refresh.disabled = on || !host.get(entry.id)?.worker;
    entry.refresh.textContent = on ? 'Refreshing…' : 'Refresh';
    entry.refresh.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  function applyDisplay(entry, plugin) {
    const fixed = typeof plugin.height === 'number';
    entry.root.dataset.height = fixed ? 'fixed' : plugin.height;
    entry.root.style.setProperty('--po-h', fixed ? `${plugin.height}px` : '');
    entry.root.dataset.updates = plugin.updates;
  }

  function patchBlocks(container, blocks) {
    const old = new Map();
    const scroll = new Map();
    for (const node of container.children) {
      if (node.dataset?.key) old.set(node.dataset.key, node);
      if (node.scrollTop || node.scrollLeft) scroll.set(node.dataset?.key ?? '', { top: node.scrollTop, left: node.scrollLeft });
    }
    const nodes = blocks.map((block, index) => {
      const key = block.id !== null && block.id !== undefined ? `id:${block.id}` : `#${index}`;
      const previous = old.get(key);
      if (previous && previous.block === block) return previous;
      if (previous && previous.block?.kind === block.kind && (block.kind === 'text' || block.kind === 'json')) {
        if (previous.textContent !== block.text) previous.textContent = block.text;
        previous.block = block;
        return previous;
      }
      const node = renderBlock(doc, block);
      node.dataset.key = key;
      node.block = block;
      return node;
    });
    if (nodes.length !== container.children.length || nodes.some((node, index) => container.children[index] !== node)) {
      container.replaceChildren(...nodes);
    }
    for (const node of nodes) {
      const at = scroll.get(node.dataset.key);
      if (at && (node.scrollTop !== at.top || node.scrollLeft !== at.left)) {
        node.scrollTop = at.top;
        node.scrollLeft = at.left;
      }
    }
  }

  function card(plugin) {
    let entry = S.cards.get(plugin.id);
    if (!entry) {
      const root = el('details', 'po-card');
      const head = el('summary', 'po-head');
      const name = el('b', 'po-name');
      const status = el('span', 'po-status');
      const badge = el('span', 'po-badge');
      const fresh = el('span', 'po-fresh', 'new data');
      fresh.hidden = true;
      const tools = el('div', 'po-tools');
      const refresh = button('Refresh', 'po-refresh', `Refresh the output of ${plugin.name}`, () => {
        const current = S.cards.get(plugin.id);
        if (!current || current.loading) return;
        const listens = host.refresh?.(plugin.id) === true;
        const started = now();
        current.loading = {
          base: [...(host.get(plugin.id)?.output?.blocks ?? [])],
          until: started + (listens ? REFRESH_WAIT_MS : REFRESH_MIN_MS),
          minUntil: started + REFRESH_MIN_MS,
          listens,
        };
        current.force = true;
        current.acceptUntil = started + (listens ? REFRESH_WAIT_MS : 1500);
        setLoading(current, true);
        schedule(plugin.id);
        setTimer(() => {
          const item = S.cards.get(plugin.id);
          if (item?.loading) { item.loading = null; setLoading(item, false); }
        }, listens ? REFRESH_WAIT_MS : REFRESH_MIN_MS);
      });
      const stop = button('Stop', 'po-stop', `Stop extension ${plugin.name}`, () => { host.stop(plugin.id); schedule(plugin.id); });
      const restart = button('Restart', 'po-restart', `Restart extension ${plugin.name}`, () => { host.restart(plugin.id); schedule(plugin.id); });
      const expand = button('⤢ Expand', 'po-expand', `Open the output of ${plugin.name} in a large window`, () => {
        const current = S.cards.get(plugin.id);
        if (!current || !modals) return;
        if (current.expanded) { current.expanded.modal.close('code'); return; }
        const container = el('div', 'po-blocks po-expanded');
        container.dataset.height = 'auto';
        const modal = modals.open({
          title: plugin.name,
          size: 'full',
          content: container,
          label: 'extension output',
          onClose: () => { const item = S.cards.get(plugin.id); if (item) item.expanded = null; },
        });
        current.expanded = { modal, container };
        current.force = true;
        schedule(plugin.id);
      });
      expand.hidden = !modals;
      tools.append(refresh, expand, stop, restart);
      const actions = buttonGroup(`Buttons of extension ${plugin.name}`);
      const blocks = el('div', 'po-blocks');
      const errors = el('div', 'po-errors');
      const consoleBox = el('details', 'po-console');
      const consoleSummary = el('summary', '', 'Console');
      const consoleLines = el('div', 'po-console-lines');
      consoleBox.append(consoleSummary, consoleLines);
      head.append(name, status, badge, fresh);
      root.append(head, tools, actions, errors, blocks, consoleBox);
      // Open the first card automatically if the user has not explicitly closed it
      root.open = S.open.size === 0 ? true : S.open.has(plugin.id);
      if (root.open) S.open.add(plugin.id);
      root.addEventListener('toggle', () => {
        if (root.open) {
          S.open.add(plugin.id);
          const current = S.cards.get(plugin.id);
          if (current) current.force = true;
          schedule(plugin.id);
        } else {
          S.open.delete(plugin.id);
        }
      });
      entry = { id: plugin.id, root, name, status, badge, fresh, refresh, stop, restart, actions, blocks, errors, consoleBox, consoleSummary, consoleLines, consoleCount: -1, errorCount: -1, force: true, acceptUntil: 0 };
      S.cards.set(plugin.id, entry);
    }
    const live = host.get(plugin.id);
    const status = live?.status ?? 'parado';
    entry.name.textContent = plugin.name;
    entry.status.textContent = STATUS_LABEL[status] ?? status;
    entry.status.dataset.state = status;
    entry.root.dataset.state = status;
    entry.badge.textContent = live?.output?.badge ?? '';
    entry.badge.hidden = !entry.badge.textContent;
    entry.stop.disabled = !live?.worker;
    entry.restart.disabled = !plugin.enabled;
    entry.refresh.disabled = !live?.worker || !!entry.loading;
    applyDisplay(entry, plugin);
    syncButtons(entry.actions, buttonItems(plugin, live, 'plugin'), { onClick: clickButton });
    if (live) {
      const blocks = live.output.blocks;
      const changedBlocks = entry.force || entry.lastStatus !== status || !entry.lastBlocks || blocks.length !== entry.lastBlocks.length || blocks.some((block, index) => entry.lastBlocks[index] !== block);
      const hold = plugin.updates === 'manual' && entry.lastBlocks && !entry.force && now() > entry.acceptUntil && entry.lastStatus === status;
      const visible = entry.root.open || !!entry.expanded;
      if (changedBlocks && (hold || !visible)) {
        entry.pending = true;
      } else if (changedBlocks && visible) {
        patchBlocks(entry.blocks, blocks);
        if (entry.expanded) patchBlocks(entry.expanded.container, blocks);
        entry.lastBlocks = [...blocks];
        entry.lastStatus = status;
        entry.pending = false;
        entry.force = false;
        if (!blocks.length) {
          entry.blocks.replaceChildren(el('p', 'po-empty', status === 'rodando'
            ? 'No output yet (use lab.ui.text, kv, table or json).'
            : status === 'erro'
              ? 'The extension stopped with an error.'
              : 'Extension stopped.'));
        }
      }
      entry.fresh.hidden = !(entry.pending && plugin.updates === 'manual');
      entry.refresh.classList.toggle('has-news', !entry.fresh.hidden);
      if (entry.loading?.listens) {
        const base = entry.loading.base;
        const didChange = blocks.length !== base.length || blocks.some((block, index) => base[index] !== block);
        if (didChange) {
          const wait = entry.loading.minUntil - now();
          if (wait <= 0) { entry.loading = null; setLoading(entry, false); }
          else setTimer(() => schedule(plugin.id), wait);
        }
      }
      if (entry.root.open && (entry.errorCount !== live.errors.length || entry.errorsRef !== live.errors[live.errors.length - 1])) {
        entry.errors.replaceChildren(...live.errors.slice(-5).map((error) => el('pre', 'po-error', `${error.phase}: ${error.message}${error.stack ? '\n' + error.stack : ''}`)));
        entry.errorCount = live.errors.length;
        entry.errorsRef = live.errors[live.errors.length - 1];
      }
      if (entry.consoleCount !== live.console.length || entry.consoleRef !== live.console[live.console.length - 1]) {
        entry.consoleSummary.textContent = `Console (${live.console.length})`;
        if (entry.consoleBox.open) {
          entry.consoleLines.replaceChildren(...live.console.map((line) => el('div', `po-console-line level-${line.level}`, line.text)));
        }
        entry.consoleCount = live.console.length;
        entry.consoleRef = live.console[live.console.length - 1];
      }
      entry.consoleBox.hidden = !live.console.length;
    }
    return entry.root;
  }

  function renderOutput(all = false) {
    S.timer = null;
    S.lastRender = now();
    updateMeta();
    if (!outputRoot || !outputRoot.open) {
      for (const plugin of S.plugins) {
        const entry = S.cards.get(plugin.id);
        if (entry?.expanded && (all || S.dirty.has(plugin.id))) card(plugin);
      }
      S.dirty.clear();
      return;
    }
    const container = outputRoot.querySelector('.po-cards');
    if (!container) return;
    const shown = S.plugins.filter((plugin) => plugin.enabled || host.get(plugin.id)?.worker || host.get(plugin.id)?.status === 'erro');
    for (const id of [...S.cards.keys()]) if (!shown.some((plugin) => plugin.id === id)) S.cards.delete(id);
    const cards = shown.map((plugin) => (all || S.dirty.has(plugin.id) || !S.cards.has(plugin.id)) ? card(plugin) : S.cards.get(plugin.id).root);
    S.dirty.clear();
    if (cards.length !== container.children.length || cards.some((node, index) => container.children[index] !== node)) {
      container.replaceChildren(...cards);
    }
    if (typeof URL?.revokeObjectURL === 'function') {
      releaseImages(new Set((host.list?.() ?? []).flatMap((plugin) => plugin.output?.blocks ?? []).filter((block) => block.kind === 'image').map((block) => block.blob)));
    }
    if (!cards.length) {
      container.replaceChildren(el('p', 'po-empty', S.plugins.length ? 'No extension is on. Turn one on in Controls › Extensions.' : 'No extensions.'));
    }
  }

  function schedule(id) {
    if (id) S.dirty.add(id);
    if (S.timer !== null) return;
    S.timer = setTimer(() => renderOutput(false), Math.max(0, S.lastRender + RENDER_MS - now()));
  }

  outputRoot?.addEventListener('toggle', () => { if (outputRoot.open) renderOutput(true); });
  outputRoot?.addEventListener('click', (event) => {
    const box = event.target?.closest?.('.po-console');
    if (box) {
      setTimer(() => {
        for (const [id, entry] of S.cards) if (entry.consoleBox === box) { entry.consoleCount = -1; schedule(id); }
      }, 0);
    }
  });

  // ---- Plugin power selector ------------------------------------------------------------------------------------------
  const powerNode = $('pl-power');
  const showPower = (level) => {
    const note = $('pl-power-note');
    if (note) note.textContent = `${POWER_NOTES[level]} ${POWER_HELP}`;
  };
  if (powerNode) {
    const level = loadPower();
    powerNode.value = level;
    host.setPower?.(level);
    showPower(level);
    try { onPower(level); } catch { /* engine may not exist yet */ }
    powerNode.addEventListener('change', () => {
      const next = sanitizePower(powerNode.value);
      powerNode.value = next;
      savePower(next);
      host.setPower?.(next);
      showPower(next);
      try { onPower(next); } catch { /* engine may not exist yet */ }
    });
  }

  function upsert(items) {
    for (const item of items) {
      const at = S.plugins.findIndex((plugin) => (item.id !== undefined && plugin.id === item.id) || plugin.name.trim().toLowerCase() === String(item.name).trim().toLowerCase());
      const plugin = normalizePlugin({ ...item, id: at >= 0 ? S.plugins[at].id : item.id, enabled: item.enabled !== false });
      if (at >= 0) S.plugins[at] = plugin;
      else S.plugins.push(plugin);
    }
    S.plugins = S.plugins.slice(0, MAX_PLUGINS);
    changed();
  }

  host.setPlugins(S.plugins);
  renderList();

  return {
    showPowerStats(status) { const node = $('pl-power-stats'); if (node) node.textContent = powerStatsText(status); },
    get power() { return sanitizePower(powerNode?.value); },
    changed: (id) => schedule(id),
    refresh() { updateMeta(); schedule(); },
    open: openDialog,
    get state() { return S; },
    upsert,
    list: () => S.plugins.map((plugin) => ({ ...plugin })),
    save(spec = {}) {
      const at = spec.id === undefined || spec.id === null ? -1 : S.plugins.findIndex((plugin) => plugin.id === String(spec.id));
      if (spec.id !== undefined && spec.id !== null && at < 0) throw Object.assign(new Error(`No extension with id ${spec.id}.`), { code: 'not-found' });
      const base = at >= 0 ? S.plugins[at] : { enabled: true, packageFilter: '' };
      const fields = {};
      for (const key of ['name', 'code', 'enabled', 'packageFilter', 'updates', 'height']) {
        if (spec[key] !== undefined) fields[key] = spec[key];
      }
      const draft = { ...base, ...fields };
      const { errors } = validatePlugin(draft);
      if (errors.length) throw Object.assign(new Error(errors.map((error) => error.message).join(' ')), { code: 'bad-args', errors });
      if (at < 0 && S.plugins.length >= MAX_PLUGINS) throw Object.assign(new Error(`At most ${MAX_PLUGINS} extensions.`), { code: 'bad-args' });
      const plugin = normalizePlugin(at >= 0 ? draft : { ...draft, id: undefined });
      if (at >= 0) S.plugins[at] = plugin;
      else S.plugins.push(plugin);
      changed();
      return { plugin: { ...plugin }, created: at < 0 };
    },
    remove(id) {
      const at = S.plugins.findIndex((plugin) => plugin.id === String(id));
      if (at < 0) return false;
      S.plugins.splice(at, 1);
      S.expanded.delete(String(id));
      changed();
      return true;
    },
  };
}
