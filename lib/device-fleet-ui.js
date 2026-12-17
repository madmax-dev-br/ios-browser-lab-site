// Sidebar Devices tab, stage layout switchers, and per-device slot headers.
// The Android lab's src/device-fleet-ui.js, adapted to the iOS lab (see ORIGIN.md): a session here is { id, profileId, slotIndex, label, primary, status, app, settings }
// (fleet.mjs), the screens are devices.mjs's, the memory budget is the engine's address-space setting, and the side-by-side stage is a grid of slots (#fleet-grid) whose
// boxes the devices are laid over.
import { COMPACT_MEMORY_MIB, DYNAMIC_MEMORY_MIB, gridShape } from './device-fleet.js?b=27f4515186197ca7f6c5e6d4ee0a6245b962f6c7';
import { geometryFor } from '../devices.mjs?b=27f4515186197ca7f6c5e6d4ee0a6245b962f6c7';

const statusKind = session => (['error', 'busy', 'running'].includes(session.status) ? session.status : 'idle');
const statusText = session => ({ error: 'stopped', busy: 'opening', running: 'running', idle: 'idle' })[statusKind(session)];
const appSubtitle = session => session.app || 'Home';
const memoryLabel = settings => (settings.engine === 'source-dev' ? 'source-built module' : settings.memoryMiB > 0 ? `Fixed ${settings.memoryMiB} MiB` : 'Dynamic memory');

/** Coordinates the Devices tab, Saved Profiles UI, Active Instances UI, and Stage Mode controls. */
export function createFleetUI({
  $,
  doc = globalThis.document,
  fleetStore,
  screenPresets = [],
  modalHost = null,
  getSessions = () => [],
  getActive = () => null,
  getStageMode = () => 'single',
  setStageMode = () => {},
  onFocus = () => {},
  onSpawn = () => {},
  onClose = () => {},
  onTabChange = () => {},
} = {}) {
  const tabControls = $('rail-tab-controls');
  const tabDevices = $('rail-tab-devices');
  const paneControls = $('rail-pane-controls');
  const paneDevices = $('rail-pane-devices');
  if (!tabControls || !tabDevices || !paneControls || !paneDevices || typeof doc?.createElement !== 'function') {
    return { render() {}, switchTab() {}, slotBoxes() { return []; }, get tab() { return 'controls'; } };
  }

  let currentTab = 'controls';
  function switchTab(tab) {
    currentTab = tab === 'devices' ? 'devices' : 'controls';
    const isDevices = currentTab === 'devices';
    tabControls.classList.toggle('is-active', !isDevices);
    tabDevices.classList.toggle('is-active', isDevices);
    tabControls.setAttribute('aria-selected', String(!isDevices));
    tabDevices.setAttribute('aria-selected', String(isDevices));
    paneControls.hidden = isDevices;
    paneDevices.hidden = !isDevices;
    if (isDevices) render();
    onTabChange(currentTab);
  }

  tabControls.addEventListener('click', () => switchTab('controls'));
  tabDevices.addEventListener('click', () => switchTab('devices'));
  $('focused-device-manage')?.addEventListener('click', () => switchTab('devices'));
  $('stage-add-device')?.addEventListener('click', () => switchTab('devices'));

  for (const [btn, mode] of [
    [$('stage-view-single'), 'single'],
    [$('stage-view-grid'), 'grid'],
    [$('fleet-view-single'), 'single'],
    [$('fleet-view-grid'), 'grid'],
  ]) {
    btn?.addEventListener('click', () => setStageMode(mode));
  }

  $('stage-focus-select')?.addEventListener('change', event => {
    const id = event.target.value;
    if (id) onFocus(id);
  });

  // New Device inline form
  const newBtn = $('fleet-new-btn');
  const newForm = $('fleet-new-form');
  const newName = $('fleet-new-name');
  const newScreen = $('fleet-new-screen');
  const newOrientation = $('fleet-new-orientation');
  const newMemory = $('fleet-new-memory');
  const newDark = $('fleet-new-dark');
  const newError = $('fleet-new-error');
  const newSaveOnly = $('fleet-new-save');
  const newCancel = $('fleet-new-cancel');

  if (newScreen && screenPresets.length) {
    newScreen.replaceChildren(...screenPresets.map(([value, label]) => {
      const opt = doc.createElement('option');
      opt.value = value;
      opt.textContent = label;
      return opt;
    }));
  }

  const openNewForm = (open) => {
    if (!newForm) return;
    newForm.hidden = !open;
    if (newError) { newError.hidden = true; newError.textContent = ''; }
    if (open) {
      const count = fleetStore.list().length + 1;
      if (newName) newName.value = `Device ${count}`;
      if (newScreen && screenPresets.length) newScreen.value = screenPresets[0][0];
      if (newOrientation) newOrientation.value = 'portrait';
      if (newMemory) newMemory.value = 'compact';
      if (newDark) newDark.checked = false;
      newName?.focus?.();
      newName?.select?.();
    }
  };

  const submitNewProfile = ({ spawn }) => {
    const name = String(newName?.value ?? '').trim();
    if (!name) {
      if (newError) { newError.textContent = 'Enter a name for the device.'; newError.hidden = false; }
      newName?.focus?.();
      return;
    }
    try {
      const profile = fleetStore.create({
        name,
        screen: newScreen?.value || screenPresets[0]?.[0] || null,
        orientation: newOrientation?.value === 'landscape' ? 'landscape' : 'portrait',
        dark: !!newDark?.checked,
        memoryMiB: newMemory?.value === 'dynamic' ? DYNAMIC_MEMORY_MIB : COMPACT_MEMORY_MIB,
      });
      openNewForm(false);
      render();
      if (spawn) onSpawn(profile.id);
    } catch (error) {
      if (newError) { newError.textContent = error?.message || String(error); newError.hidden = false; }
    }
  };

  newBtn?.addEventListener('click', () => openNewForm(newForm?.hidden !== false));
  newCancel?.addEventListener('click', () => openNewForm(false));
  newForm?.addEventListener('submit', event => { event.preventDefault(); submitNewProfile({ spawn: true }); });
  newSaveOnly?.addEventListener('click', () => submitNewProfile({ spawn: false }));

  async function askRename(profile) {
    if (profile.builtIn) return;
    if (!modalHost?.open) return;
    const next = await new Promise(resolve => {
      const box = doc.createElement('form');
      box.className = 'fleet-new-form';
      box.style.border = '0';
      box.style.padding = '0';
      const label = doc.createElement('label');
      label.className = 'cp-field';
      const span = doc.createElement('span'); span.textContent = 'Device name';
      const input = doc.createElement('input');
      input.type = 'text'; input.maxLength = 48; input.value = profile.name;
      label.append(span, input);
      const actions = doc.createElement('div');
      actions.className = 'fleet-form-actions';
      const ok = doc.createElement('button'); ok.type = 'submit'; ok.className = 'cp-button primary'; ok.textContent = 'Save';
      const cancel = doc.createElement('button'); cancel.type = 'button'; cancel.className = 'cp-button'; cancel.textContent = 'Cancel';
      actions.append(ok, cancel);
      box.append(label, actions);
      let settled = false;
      const done = val => { if (settled) return; settled = true; modal.close(); resolve(val); };
      const modal = modalHost.open({ title: `Rename ${profile.name}`, size: 'small', content: box, onClose: () => { if (!settled) { settled = true; resolve(null); } } });
      box.addEventListener('submit', event => { event.preventDefault(); done(input.value.trim() || null); });
      cancel.addEventListener('click', () => done(null));
      setTimeout(() => { input.focus(); input.select(); }, 0);
    });
    if (!next || next === profile.name) return;
    try {
      fleetStore.rename(profile.id, next);
      render();
    } catch { /* ignore invalid name */ }
  }

  const el = (tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (cls, text, onClick, title) => { const b = el('button', cls, text); b.type = 'button'; if (title) b.title = title; b.addEventListener('click', onClick); return b; };

  // The side-by-side stage: one slot per active instance (its bar: status, name, app, Solo, Close) over an empty box; fleet.mjs lays each instance's device over its box.
  const grid = $('fleet-grid');
  let gridKey = '';
  function renderGrid(sessions, active, mode) {
    if (!grid) return;
    const show = mode === 'grid' && sessions.length > 1;
    grid.hidden = !show;
    if (!show) { if (gridKey) { grid.replaceChildren(); gridKey = ''; } return; }
    const shape = gridShape(sessions.length, grid.clientWidth || 800, grid.clientHeight || 600);
    grid.style.setProperty('--fleet-columns', String(shape.columns)); grid.style.setProperty('--fleet-rows', String(shape.rows));
    const key = JSON.stringify(sessions.map(s => [s.id, s.label, s.status, s.app, s.primary, s.id === active?.id]));
    if (key === gridKey) return;
    gridKey = key;
    grid.replaceChildren(...sessions.map(session => {
      const isFocused = active?.id === session.id;
      const slot = el('div', `device-slot${isFocused ? ' is-focused' : ''}`); slot.dataset.session = session.id; slot.dataset.multi = 'true';
      slot.addEventListener('click', event => { if (!event.target.closest('button')) onFocus(session.id); });
      const bar = el('div', 'device-slot-bar'); bar.title = isFocused ? `${session.label}: the Controls and the tools below show this device` : `Focus ${session.label}: the Controls and the tools below follow it`;
      bar.append(el('span', `fleet-dot ${statusKind(session)}`), el('span', 'device-slot-title', session.label), el('span', 'device-slot-app', appSubtitle(session)), el('span', 'device-slot-ram', statusText(session)));
      bar.append(button('device-slot-btn solo', 'Solo', () => { onFocus(session.id); setStageMode('single'); }, 'Show only this device'));
      if (!session.primary) bar.append(button('device-slot-btn close', '✕', () => onClose(session.id), `Close ${session.label}`));
      const box = el('div', 'device-slot-box'); box.dataset.session = session.id;
      slot.append(bar, box);
      return slot;
    }));
  }
  /** Renders the active device's slot bar right above the phone bezel in Single mode when 2+ devices are active (matching apk-browser-lab-site). */
  let singleBarKey = '';
  function renderSingleSlotBar(sessions, active, mode) {
    const stage = $('preview-stage');
    const slot = $('stage-device-slot');
    const bar = $('stage-slot-bar');
    const multi = sessions.length > 1;
    if (stage) { stage.dataset.stageMode = mode; stage.dataset.deviceCount = String(sessions.length); }
    if (slot) slot.dataset.multi = multi ? 'true' : 'false';
    if (!bar) return;
    const show = multi && mode === 'single' && !!active;
    bar.hidden = !show;
    if (!show) { singleBarKey = ''; return; }
    const key = `${active.id}|${active.label}|${active.status}|${active.app}|${active.primary}`;
    if (key === singleBarKey) return;
    singleBarKey = key;
    bar.replaceChildren(
      el('span', `fleet-dot ${statusKind(active)}`),
      el('span', 'device-slot-title', active.label),
      el('span', 'device-slot-app', appSubtitle(active)),
      el('span', 'device-slot-ram', statusText(active)),
      button('device-slot-btn solo', 'All', () => setStageMode('grid'), 'Show all devices side by side'),
      ...(!active.primary ? [button('device-slot-btn close', '✕', () => onClose(active.id), `Close ${active.label}`)] : [])
    );
  }
  /** The viewport boxes of the grid's slots, for the devices laid over them: [{ id, left, top, width, height }] (empty outside the side-by-side view). */
  function slotBoxes() {
    if (!grid || grid.hidden) return [];
    return [...grid.querySelectorAll('.device-slot-box')].map(box => { const r = box.getBoundingClientRect(); return { id: box.dataset.session, left: r.left, top: r.top, width: r.width, height: r.height }; });
  }

  function render() {
    const sessions = getSessions(), active = getActive(), mode = getStageMode();
    const multi = sessions.length > 1;

    if ($('rail-devices-count')) $('rail-devices-count').textContent = String(sessions.length);
    if ($('fleet-active-count')) $('fleet-active-count').textContent = String(sessions.length);
    if ($('focused-device-banner')) {
      $('focused-device-banner').hidden = !multi;
      if ($('focused-device-label') && active) $('focused-device-label').textContent = `Focused: ${active.label}`;
    }
    if ($('dock-device-badge')) {
      $('dock-device-badge').hidden = !multi;
      if (active) $('dock-device-badge').textContent = `Device: ${active.label}`;
    }

    const stageControls = $('stage-device-controls');
    if (stageControls) stageControls.hidden = !multi;
    const focusSelect = $('stage-focus-select');
    if (focusSelect) {
      focusSelect.replaceChildren(...sessions.map(session => {
        const opt = doc.createElement('option');
        opt.value = session.id;
        opt.textContent = session.label;
        return opt;
      }));
      if (active) focusSelect.value = active.id;
    }

    for (const [btn, target] of [
      [$('stage-view-single'), 'single'],
      [$('stage-view-grid'), 'grid'],
      [$('fleet-view-single'), 'single'],
      [$('fleet-view-grid'), 'grid'],
    ]) {
      btn?.setAttribute('aria-pressed', String(mode === target));
    }
    if ($('fleet-view-grid')) $('fleet-view-grid').disabled = sessions.length < 2;

    renderSingleSlotBar(sessions, active, mode);
    renderGrid(sessions, active, mode);

    const activeList = $('fleet-active-list');
    if (activeList) {
      activeList.replaceChildren(...sessions.map(session => {
        const isFocused = active?.id === session.id;
        const li = el('li', `fleet-item${isFocused ? ' is-focused' : ''}`); li.dataset.session = session.id;
        const top = el('div', 'fleet-item-top');
        top.append(el('span', `fleet-dot ${statusKind(session)}`), el('span', 'fleet-item-name', session.label));
        top.append(el('span', `fleet-item-pill${isFocused ? ' focus-pill' : ''}`, isFocused ? 'Focused' : statusText(session)));

        const g = geometryFor(session.settings);
        const meta = el('div', 'fleet-item-meta', `${appSubtitle(session)} · ${g.width}×${g.height} · ${session.settings.orientation} · ${statusText(session)}`);

        const actions = el('div', 'fleet-actions');
        if (!isFocused) actions.append(button('cp-button primary', 'Focus', () => onFocus(session.id)));
        if (multi) actions.append(button('cp-button', 'Focus solo', () => { onFocus(session.id); setStageMode('single'); }));
        if (!session.primary) actions.append(button('cp-button danger', 'Close', () => onClose(session.id)));
        else if (session.status === 'running' || session.status === 'busy') actions.append(button('cp-button danger', 'Stop app', () => onClose(session.id)));

        li.append(top, meta, actions);
        return li;
      }));
    }

    const savedList = $('fleet-saved-list');
    if (savedList) {
      const profiles = fleetStore.list();
      savedList.replaceChildren(...profiles.map(profile => {
        const running = sessions.filter(s => s.profileId === profile.id);
        const li = el('li', 'fleet-item'); li.dataset.profile = profile.id;
        const top = el('div', 'fleet-item-top');
        top.append(el('span', 'fleet-item-name', profile.name));
        if (profile.builtIn) top.append(el('span', 'fleet-item-pill', 'Default'));
        else if (running.length) top.append(el('span', 'fleet-item-pill', `${running.length} active`));

        const g = geometryFor(profile.settings);
        const meta = el('div', 'fleet-item-meta', `${g.name} · ${g.width} × ${g.height} · ${profile.settings.orientation}${profile.settings.dark ? ' · dark' : ''} · ${memoryLabel(profile.settings)}`);

        const actions = el('div', 'fleet-actions');
        actions.append(button('cp-button primary', '+ Spawn', () => onSpawn(profile.id)));

        if (running.length) actions.append(button('cp-button', running.length > 1 ? `Focus (${running.length})` : 'Focus', () => { onFocus(running[0].id); }));

        actions.append(button('cp-button', 'Duplicate', () => { fleetStore.duplicate(profile.id); render(); }));

        if (!profile.builtIn) {
          const delBtn = button('cp-button danger', 'Delete', async () => {
            if (modalHost?.ask) {
              const ok = await modalHost.ask({
                title: `Delete ${profile.name}?`,
                message: 'Removes this saved device profile. Running instances of it can keep running or be closed separately.',
                confirmLabel: 'Delete',
                danger: true,
              });
              if (!ok) return;
            }
            fleetStore.remove(profile.id);
            render();
          });
          actions.append(button('cp-button', 'Rename', () => askRename(profile)), delBtn);
        }

        li.append(top, meta, actions);
        return li;
      }));
    }
  }

  return { render, switchTab, slotBoxes, get tab() { return currentTab; } };
}
