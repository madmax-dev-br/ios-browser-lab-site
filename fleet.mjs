// Several virtual devices in one page (the Devices tab; the Android lab's multi-device fleet, src/app.js sessions).
//
// On Android every instance lives in the page's one script, each with its own Worker. Here an extra device is the lab page itself loaded again in an iframe of this
// page (?fleet-instance=<id>): its own script realm, so its own engine Worker, device view and canvas, run state, execution log, console and network log, fonts and
// bitmaps (the painter keeps those per realm), without the single-device page's code changing. The first device is this page, exactly as it is without the fleet.
//
// One controller (this page: window.__iosFleet) keeps the list of instances, which one is focused and the stage layout; every document (this page and each instance)
// renders the same Devices tab from it (lib/device-fleet-ui.js). The focused instance shows its whole chrome (Controls, preview bar, tools dock); in the side-by-side
// stage the focused document draws the grid of slots and the other instances' devices are laid over their boxes. An extra device loads nothing of the engine until an
// app is opened on it (no prewarm, no idle download). No instance is created until the user asks for one: with one device the page is the page it was.
import { createFleetStore, DEFAULT_PROFILE_ID, instanceLabel, nextSlotIndex, storageSuffixForInstance } from './lib/device-fleet.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { createFleetUI } from './lib/device-fleet-ui.js?b=62b807821defaf0b886e7c499cf960196387a647';

const PRIMARY_ID = 'primary';
/** The parameters of this page's URL an instance is opened with too (the same engine build, examples and switches), plus its identity. */
function instanceUrl(win, session) {
  const params = new URLSearchParams(win.location.search);
  for (const key of [...params.keys()]) if (key.startsWith('fleet-')) params.delete(key);
  params.set('fleet-instance', session.id); params.set('fleet-profile', session.profileId); params.set('fleet-slot', String(session.slotIndex));
  return `${win.location.pathname}?${params}`;
}

function createController(win) {
  const doc = win.document, root = doc.documentElement, store = createFleetStore({ storage: win.localStorage });
  const listeners = new Map();   // session id -> the function its document registered
  const primary = { id: PRIMARY_ID, profileId: DEFAULT_PROFILE_ID, slotIndex: 1, label: instanceLabel('Default', 1), primary: true, status: 'idle', app: '', settings: store.get(DEFAULT_PROFILE_ID).settings, frame: null, win };
  const sessions = [primary];
  let active = primary, stageMode = 'single', railTab = 'controls', boxes = null, layer = null;

  const notify = () => { layout(); for (const fn of [...listeners.values()]) { try { fn(); } catch { /* a document that is going away */ } } };
  const find = (id) => sessions.find((s) => s.id === id) ?? null;

  /** Which part each document plays, and where the devices laid over the focused document's grid go. */
  function layout() {
    const multi = sessions.length > 1;
    for (const s of sessions) {
      const role = !multi ? null : s === active ? 'focused' : stageMode === 'grid' ? 'satellite' : 'hidden';
      const target = s.frame ? s.frame.contentDocument?.documentElement : root;
      if (target) { if (role) target.dataset.fleetRole = role; else delete target.dataset.fleetRole; if (multi) target.dataset.fleetMode = stageMode; else delete target.dataset.fleetMode; }
      if (s.frame) { s.frame.dataset.role = role ?? 'hidden'; s.frame.dataset.over = active.frame ? 'frame' : 'page'; }
    }
    place();
  }
  function place() {
    const origin = active.frame ? active.frame.getBoundingClientRect() : { left: 0, top: 0 };
    for (const s of sessions) {
      if (s === active) continue;
      const box = sessions.length > 1 && stageMode === 'grid' ? boxes?.find((b) => b.id === s.id) : null;
      const style = s.frame ? s.frame.style : root.style, shown = !!box && !box.covered && box.height - box.clip > 40;
      if (s.frame) {
        if (s.frame.dataset.role !== 'satellite') { for (const k of ['left', 'top', 'width', 'height', 'clip-path', 'visibility']) style.removeProperty(k); continue; }
        style.visibility = shown ? 'visible' : 'hidden';
        if (box) { style.left = `${origin.left + box.left}px`; style.top = `${origin.top + box.top}px`; style.width = `${box.width}px`; style.height = `${box.height}px`; style.clipPath = box.clip > 0 ? `inset(0 0 ${box.clip}px 0)` : 'none'; }
      } else if (root.dataset.fleetRole === 'satellite') {
        if (shown) { root.dataset.fleetStage = 'box'; for (const [k, v] of [['x', origin.left + box.left], ['y', origin.top + box.top], ['w', box.width], ['h', box.height], ['clip', box.clip]]) style.setProperty(`--fleet-${k}`, `${v}px`); } else delete root.dataset.fleetStage;
      }
    }
  }

  const controller = {
    store, sessions, primaryId: PRIMARY_ID,
    get active() { return active; }, get stageMode() { return stageMode; }, get railTab() { return railTab; },
    setRailTab(tab) { if (tab === railTab) return; railTab = tab; notify(); },
    subscribe(id, fn) { listeners.set(id, fn); }, find,
    /** A new instance of a saved profile: its own page in an iframe, focused, with the stage side by side (as the Android lab does). */
    spawn(profileId = DEFAULT_PROFILE_ID) {
      const profile = store.get(profileId), slotIndex = nextSlotIndex(profile.id, sessions);
      const session = { id: `${profile.id}-${slotIndex}`, profileId: profile.id, slotIndex, label: instanceLabel(profile.name, slotIndex), primary: false, status: 'idle', app: '', settings: profile.settings, frame: null, win: null, storageSuffix: storageSuffixForInstance(profile.id, slotIndex) };
      if (!layer) { layer = doc.createElement('div'); layer.id = 'fleet-layer'; layer.className = 'fleet-layer'; doc.body.append(layer); }
      const frame = doc.createElement('iframe'); frame.className = 'fleet-frame'; frame.title = `Virtual device ${session.label}`; frame.dataset.session = session.id; frame.dataset.role = 'hidden';
      frame.src = instanceUrl(win, session); session.frame = frame; sessions.push(session); layer.append(frame); session.win = frame.contentWindow;
      frame.addEventListener('load', () => { session.win = frame.contentWindow; try { frame.contentDocument.documentElement.dataset.theme = root.dataset.theme; } catch { /* not loaded */ } layout(); });
      active = session; stageMode = 'grid'; boxes = null; notify();
      return session;
    },
    focus(id) { const next = find(id); if (!next || next === active) return false; active = next; boxes = null; notify(); return true; },
    /** Closes an extra instance (its page, its Worker and what it kept in memory go with the iframe). The first device is the page itself: closing it only ends its app. */
    async close(id) {
      const target = find(id); if (!target) return false;
      if (target.primary) { try { await target.win.iosLab?.goHome?.(); } catch { /* nothing runs */ } return false; }
      try { await Promise.race([target.win?.iosLab?.stop?.(), new Promise((r) => setTimeout(r, 1500))]); } catch { /* the iframe's removal ends it */ }
      const at = sessions.indexOf(target); if (at < 0) return false;
      sessions.splice(at, 1); listeners.delete(id); target.frame?.remove();
      if (sessions.length === 1) { stageMode = 'single'; delete root.dataset.fleetStage; }
      if (active === target) active = sessions[Math.min(at, sessions.length - 1)] ?? primary;
      boxes = null; notify();
      return true;
    },
    setStageMode(mode) { const next = mode === 'grid' && sessions.length > 1 ? 'grid' : 'single'; if (next === stageMode) return; stageMode = next; boxes = null; if (next === 'single') delete root.dataset.fleetStage; notify(); },
    /** What an instance says about itself: { status, app, settings }. */
    report(id, patch) {
      const s = find(id); if (!s) return;
      let changed = false; for (const key of ['status', 'app']) if (key in patch && s[key] !== patch[key]) { s[key] = patch[key]; changed = true; }
      if (patch.settings) { const text = JSON.stringify(patch.settings); if (text !== JSON.stringify(s.settings)) { s.settings = JSON.parse(text); changed = true; } }
      if (changed) notify();
    },
    /** The focused document's slot boxes, in its own viewport: [{ id, left, top, width, height, clip, covered }]. */
    setBoxes(id, next) { if (id !== active.id) return; boxes = next; place(); },
    setTheme(theme) { for (const s of sessions) { try { if (s.frame) s.frame.contentDocument.documentElement.dataset.theme = theme; } catch { /* loading */ } } },
  };
  return controller;
}

/**
 * This document's part in the fleet. On the page itself: the controller and the first device. In an instance iframe: the device the controller opened it for.
 * -> { instance, selfId, label, storageSuffix, loadSettings(), saveSettings(s), report(patch), init({ $, modalHost, screenPresets, view }) }
 */
export function connectFleet(win = globalThis) {
  const params = new URLSearchParams(win.location.search), wanted = params.get('fleet-instance');
  let controller = null, session = null;
  if (wanted && win.parent !== win) { try { controller = win.parent.__iosFleet ?? null; session = controller?.find(wanted) ?? null; } catch { controller = null; } }
  const instance = !!session;
  if (!instance) { controller = createController(win); win.__iosFleet = controller; session = controller.find(PRIMARY_ID); }
  const selfId = session.id, doc = win.document, root = doc.documentElement;
  if (instance) { root.dataset.fleetInstance = selfId; root.dataset.fleetRole = 'hidden'; }
  let ui = null, loop = 0, lastSent = '', observer = null;

  function start({ $, modalHost, screenPresets, view }) {
    const stage = $('preview-stage');
    ui = createFleetUI({ $, doc, fleetStore: controller.store, screenPresets, modalHost,
      getSessions: () => controller.sessions, getActive: () => controller.active, getStageMode: () => controller.stageMode,
      setStageMode: (mode) => controller.setStageMode(mode), onFocus: (id) => controller.focus(id), onSpawn: (id) => controller.spawn(id), onClose: (id) => controller.close(id),
      onTabChange: (tab) => controller.setRailTab(tab) });
    const focusedGrid = () => controller.active.id === selfId && controller.sessions.length > 1 && controller.stageMode === 'grid';
    let measureScheduled = 0;
    let gridObserver = null, dockObserver = null, bodyObserver = null;

    /** While this document is the focused one of a side-by-side stage: lays its own device over its box (clipped above the open tools panel) and reports the other boxes to the controller. */
    function measureNow() {
      measureScheduled = 0;
      if (!focusedGrid()) {
        lastSent = '';
        if (controller.active.id === selfId) {
          delete root.dataset.fleetStage;
          stage.style.removeProperty('visibility');
        }
        return;
      }
      const panel = doc.querySelector('.tool-dock-panel');
      const dockTop = panel && !panel.hidden ? panel.getBoundingClientRect().top : Infinity;
      const grid = $('fleet-grid');
      const out = ui.slotBoxes().map((box) => {
        const clip = Math.max(0, Math.min(box.height, box.top + box.height - dockTop));
        let covered = false;
        if (box.height - clip > 0) {
          const hit = doc.elementFromPoint(box.left + box.width / 2, box.top + (box.height - clip) / 2);
          covered = !!hit && !grid.contains(hit) && !stage.contains(hit) && !hit.classList?.contains('fleet-frame');
        }
        return { ...box, clip, covered };
      });
      const own = out.find((box) => box.id === selfId);
      if (own && !own.covered && own.height - own.clip > 40) {
        root.dataset.fleetStage = 'box';
        stage.style.removeProperty('visibility');
        for (const [k, v] of [['x', own.left], ['y', own.top], ['w', own.width], ['h', own.height], ['clip', own.clip]]) {
          root.style.setProperty(`--fleet-${k}`, `${v}px`);
        }
      } else if (own) {
        root.dataset.fleetStage = 'box';
        stage.style.visibility = 'hidden';
      } else {
        delete root.dataset.fleetStage;
        stage.style.removeProperty('visibility');
      }
      const text = JSON.stringify(out);
      if (text !== lastSent) {
        lastSent = text;
        controller.setBoxes(selfId, out);
        view.fitDevice();
      }
    }
    function scheduleMeasure() {
      if (!focusedGrid() || measureScheduled) return;
      measureScheduled = win.requestAnimationFrame(measureNow);
    }

    // Clicking on an unfocused device's home screen or bezel focuses that device immediately (just like apk-browser-lab-site).
    stage?.addEventListener('pointerdown', (e) => {
      if (controller.sessions.length < 2 || controller.active.id === selfId) return;
      if (e.target?.closest?.('#ios-canvas')) return; // let running-app canvas taps reach the app directly
      controller.focus(selfId);
    }, true);

    function ensureObservers() {
      if (typeof win.ResizeObserver === 'function' && !observer) {
        observer = new win.ResizeObserver(() => { view.fitDevice(); scheduleMeasure(); });
        if (stage) observer.observe(stage);
      }
      const grid = $('fleet-grid'), panel = doc.querySelector('.tool-dock-panel');
      if (typeof win.ResizeObserver === 'function' && !gridObserver) {
        gridObserver = new win.ResizeObserver(() => scheduleMeasure());
        if (grid) gridObserver.observe(grid);
        if (panel) gridObserver.observe(panel);
      }
      if (typeof win.MutationObserver === 'function' && !dockObserver && panel) {
        dockObserver = new win.MutationObserver(() => { scheduleMeasure(); setTimeout(scheduleMeasure, 50); });
        dockObserver.observe(panel, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
      }
      if (typeof win.MutationObserver === 'function' && !bodyObserver && doc.body) {
        bodyObserver = new win.MutationObserver(() => scheduleMeasure());
        bodyObserver.observe(doc.body, { childList: true });
      }
    }

    let wasVisible = true;
    function syncFleetVisibility() {
      const visible = controller.stageMode === 'grid' || controller.active.id === selfId;
      if (visible === wasVisible) return;
      wasVisible = visible;
      if (!visible) {
        view.trim?.({ aggressive: false });
        try { win.iosLab?.state?.engine?.memoryTrim?.({ aggressive: false }); } catch {}
      } else if (view.lastFrame && !view.lastFrame.headless && view.hasPainted) {
        view.paintFrame(view.lastFrame, { recount: false });
      }
    }
    function update() {
      if (ui.tab !== controller.railTab) ui.switchTab(controller.railTab);
      ui.render();
      syncFleetVisibility();
      if (controller.sessions.length > 1) ensureObservers();
      if (!focusedGrid() && controller.active.id === selfId) {
        delete root.dataset.fleetStage;
        stage?.style?.removeProperty('visibility');
      }
      if (focusedGrid()) {
        lastSent = '';
        scheduleMeasure();
        // Second settle pass after CSS grid layout finishes
        setTimeout(scheduleMeasure, 60);
      }
      win.requestAnimationFrame(() => { view.fitDevice(); setTimeout(() => view.fitDevice(), 50); });
    }
    controller.subscribe(selfId, update);
    win.addEventListener('resize', () => { if (controller.sessions.length > 1) { ui.render(); scheduleMeasure(); } });
    win.addEventListener('scroll', () => { if (focusedGrid()) scheduleMeasure(); }, { capture: true, passive: true });
    if (instance) win.addEventListener('storage', (event) => { if (event.key === 'iosweb-theme') root.dataset.theme = event.newValue === 'light' ? 'light' : 'dark'; });
    update();
    return ui;
  }

  return {
    instance, selfId, controller, get label() { return session.label; }, storageSuffix: instance ? session.storageSuffix : '',
    /** The settings this device starts with: its saved profile's (the first device reads the page's own key, as before). */
    loadSettings() { return JSON.parse(JSON.stringify(controller.store.get(session.profileId).settings)); },
    saveSettings(settings) { controller.store.saveSettings(session.profileId, JSON.parse(JSON.stringify(settings))); },
    report(patch) { controller.report(selfId, patch.settings ? { ...patch, settings: JSON.parse(JSON.stringify(patch.settings)) } : patch); },
    setTheme(theme) { if (!instance) controller.setTheme(theme); },
    init: start,
  };
}
