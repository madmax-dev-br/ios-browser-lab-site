// The device view: the iPhone frame on the preview stage, its system bars, the canvas the engine's frames are painted on, and input.
// It is the iOS counterpart of the Android page's src/device-view.js: the whole device is scaled to the stage with a CSS transform (fitDevice), the screen is in points,
// pointer and wheel events are converted to points and given to the engine, and the page (not the app) draws the status bar and the home indicator.
import { paint } from './engines/source-dev/host/canvas-painter.mjs?b=0b64a6fa20940848c1b255e19f2b23a54eb79e6a';
import { geometryFor } from './devices.mjs?b=0b64a6fa20940848c1b255e19f2b23a54eb79e6a';
import { layoutStatusBar, drawStatusBar, clockText } from './ios/status-bar.mjs?b=0b64a6fa20940848c1b255e19f2b23a54eb79e6a';

export function createDeviceView({ $, deviceState, input }) {
  const device = $('ios-device'), screen = $('ios-screen'), canvas = $('ios-canvas'), home = $('ios-home'), stage = $('preview-stage');
  const ctx = canvas.getContext('2d');
  const view = { geometry: null, settings: null, hasFrame: false, lastFrame: null, frames: 0 };
  let clockTimer = null;

  /** Scales the device to the stage; a zoom chosen on the stage is absolute (src/device-zoom.js), full screen always fits. */
  function fitDevice() {
    const g = view.geometry; if (!g || !stage.clientWidth) return;
    const pad = deviceState.stagePadding ?? 24;
    const available = { w: Math.max(120, stage.clientWidth - pad), h: Math.max(160, stage.clientHeight - (deviceState.stagePadding ? deviceState.stagePadding / 2 : 16)) };
    const fitted = Math.min(deviceState.maxScale ?? 0.7, available.w / (g.width + 12), available.h / (g.height + 12));
    const zoom = deviceState.zoom, scale = Number.isFinite(zoom) && zoom > 0 && !stage.classList.contains('device-fullscreen') ? zoom : fitted;
    device.style.setProperty('--scale', scale.toFixed(4));
  }

  // ---- the status bar: its own canvas above the app's, drawn from the measured metrics (ios/status-bar.mjs); content style follows the app when the engine reports it, else the appearance
  const sbCanvas = $('ios-statusbar'), sb = { metrics: null, style: null, hidden: false, reported: false };
  function statusState() {
    const s = view.settings, g = view.geometry; if (!s || !g) return null;
    const conn = s.network.connectivity, dark = sb.style ? sb.style === 'light' : s.dark;
    return { time: clockText({ mode: s.statusClock, fixed: s.statusTime, hour24: s.hour24, timeZone: s.timeZone, locale: s.locale }), battery: s.battery, charging: s.charging, wifi: conn === 'online' ? 3 : null, cellular: conn === 'offline' ? null : 4, content: dark ? 'light' : 'dark', width: g.width };
  }
  function drawStatus() {
    const g = view.geometry; if (!g || !sb.metrics) return;
    const hide = sb.hidden || g.landscape; sbCanvas.hidden = hide; if (hide) return;
    const h = Math.max(g.safeArea.top, 20), px = g.scale, w = Math.round(g.width * px), ph = Math.round(h * px);
    if (sbCanvas.width !== w || sbCanvas.height !== ph) { sbCanvas.width = w; sbCanvas.height = ph; }
    sbCanvas.style.width = `${g.width}px`; sbCanvas.style.height = `${h}px`;
    const st = statusState(), prims = layoutStatusBar(sb.metrics, st), dy = h === sb.metrics.device.statusBarHeight ? 0 : h / 2 - 32.5;   // other heights (not measured): centred on the bar
    if (dy) for (const p of prims) { if (p.y !== undefined) p.y += dy; if (p.baseline !== undefined) p.baseline += dy; if (p.cy !== undefined) p.cy += dy; if (p.clip) p.clip.y += dy; if (p.points) p.points = p.points.map(([x, y]) => [x, y + dy]); }
    drawStatusBar(sbCanvas.getContext('2d'), prims, px);
    view.statusBar = { state: st, prims, measured: g.measured && !g.landscape && g.width === 402 && h === 62 };
  }
  function updateClock() { drawStatus(); }

  /** Applies the settings that change the frame: geometry, appearance, battery, connectivity; returns the geometry. */
  function apply(settings) {
    view.settings = settings;
    const g = view.geometry = geometryFor(settings);
    device.style.setProperty('--screen-w', String(g.width)); device.style.setProperty('--screen-h', String(g.height));
    device.style.setProperty('--radius', String(g.cornerRadius));
    device.dataset.island = String(g.island && !g.landscape);
    screen.dataset.appearance = settings.dark ? 'dark' : 'light';
    device.style.setProperty('--sb-fg', settings.dark ? '#fff' : '#000');
    for (const [k, v] of Object.entries(g.safeArea)) screen.style.setProperty(`--safe-${k}`, String(v));
    device.style.setProperty('--status-h', String(Math.max(g.safeArea.top, g.landscape ? 0 : 20)));
    $('sysbar-status').hidden = g.landscape;   // iPhones in landscape hide the status bar
    $('sysbar-nav').hidden = !g.home;
    $('ios-safe-overlay').hidden = !settings.safeArea;
    $('ios-fps').hidden = !settings.frameGraph;
    const px = g.scale;
    const w = Math.round(g.width * px), h = Math.round(g.height * px);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; view.hasFrame = false; }   // resizing a canvas clears it: the engine repaints on setDevice
    canvas.style.width = `${g.width}px`; canvas.style.height = `${g.height}px`;
    $('screen-size').textContent = `${g.width} × ${g.height} pt · @${g.scale}x`;
    $('device-summary').textContent = `${g.width} × ${g.height} · ${settings.orientation}`;
    drawStatus(); clearInterval(clockTimer); clockTimer = setInterval(updateClock, 15000);
    fitDevice();
    return g;
  }

  /** Paints one frame (the op stream of the engine, in points). */
  function paintFrame(frame) {
    const g = view.geometry; if (!g) return;
    paint(ctx, frame, g.scale);
    view.hasFrame = true; view.lastFrame = frame; view.frames++;
    if (settingsFps()) { const el = $('ios-fps'); el.textContent = `frame ${frame.frameNumber ?? view.frames} · ${frame.renderMs !== undefined ? `${frame.renderMs.toFixed(1)} ms render` : ''}`; }
  }
  const settingsFps = () => view.settings?.frameGraph;

  const showApp = (on) => { home.hidden = on; };
  /** One canvas with what the device shows: the app's canvas and the status bar over it (Photo, Record, comparisons). */
  const composite = document.createElement('canvas');
  function compositeCanvas() {
    composite.width = canvas.width; composite.height = canvas.height; const c = composite.getContext('2d');
    c.fillStyle = screen.dataset.appearance === 'dark' ? '#000' : '#fff'; c.fillRect(0, 0, composite.width, composite.height); c.drawImage(canvas, 0, 0);
    if (!sbCanvas.hidden && sbCanvas.width) c.drawImage(sbCanvas, 0, 0); return composite;
  }
  const clearCanvas = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); view.hasFrame = false; };

  // ---- input: points in the screen's coordinate space ----
  const toPoints = (event) => {
    const rect = canvas.getBoundingClientRect(), g = view.geometry;
    return { x: (event.clientX - rect.left) * (g.width / rect.width), y: (event.clientY - rect.top) * (g.height / rect.height) };
  };
  // Touches. A mouse (or pen, or the first finger) is touch 0. A second finger on a touch screen is touch 1 (distinct pointerId), and so on up to 4. Two touches from a mouse:
  //   Alt held at mouse-down:        touch 1 mirrors touch 0 through the centre of the screen, as the iOS Simulator's Option-drag does;
  //   Alt + Shift held at mouse-down: the pair is placed around the pointer: touches 50 points either side of it, and dragging the mouse by v moves touch 0 by -v and touch 1 by +v
  //                                  (drag right: the fingers spread apart, a pinch out; drag left: a pinch in), so a gesture can be made on a view anywhere on the screen.
  // Both touches end together. The engine gets `id` (0, 1, ...) with each pointer event; an app that has no use for a second touch never sees one (worker.mjs).
  const touches = new Map();   // pointerId -> { id, mode: null | 'mirror' | 'pair', pivot }
  const MAX_TOUCHES = 5, SPREAD = 50, mirrorOf = ({ x, y }) => ({ x: view.geometry.width - x, y: view.geometry.height - y });
  const nextId = () => { for (let i = 0; i < MAX_TOUCHES; i++) if (![...touches.values()].some((t) => t.id === i)) return i; return null; };
  // markers for the two touches of an Alt / Alt+Shift gesture (a mouse has no second finger to see); removed when the gesture ends
  const dots = new Map();   // touch id -> element
  const mark = (id, p) => {
    let d = dots.get(id); if (!d) { d = document.createElement('div'); d.className = 'touch-dot'; d.dataset.touch = String(id); screen.append(d); dots.set(id, d); }
    const r = canvas.getBoundingClientRect(), s = screen.getBoundingClientRect(), g = view.geometry;
    d.style.left = `${r.left - s.left + p.x * r.width / g.width}px`; d.style.top = `${r.top - s.top + p.y * r.height / g.height}px`;
  };
  const clearDots = () => { for (const d of dots.values()) d.remove(); dots.clear(); };
  const sendAt = (kind, p, event, id, multi = false) => { if (multi) { if (kind === 'up' || kind === 'cancel') dots.get(id)?.remove(), dots.delete(id); else mark(id, p); } input.pointer(kind, p.x, p.y, event.timeStamp, id ? { id } : undefined); };
  const send = (kind, event) => {
    const t = touches.get(event.pointerId); if (!t) return;
    const p = toPoints(event);
    if (t.mode === 'pair') { const vx = p.x - t.pivot.x, vy = p.y - t.pivot.y; sendAt(kind, { x: t.pivot.x - SPREAD - vx, y: t.pivot.y - vy }, event, t.id, true); sendAt(kind, { x: t.pivot.x + SPREAD + vx, y: t.pivot.y + vy }, event, t.id + 1, true); return; }
    sendAt(kind, p, event, t.id, t.mode === 'mirror');
    if (t.mode === 'mirror') sendAt(kind, mirrorOf(p), event, t.id + 1, true);
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; const id = nextId(); if (id === null) return;
    canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true });
    const two = e.altKey && e.pointerType === 'mouse' && id === 0;
    touches.set(e.pointerId, { id, mode: two ? (e.shiftKey ? 'pair' : 'mirror') : null, pivot: two ? toPoints(e) : null }); send('down', e);
  });
  canvas.addEventListener('pointermove', (e) => { if (touches.has(e.pointerId) && canvas.hasPointerCapture(e.pointerId)) send('move', e); else if (!touches.size) input.hover?.(toPoints(e)); });
  canvas.addEventListener('pointerup', (e) => { send('up', e); touches.delete(e.pointerId); });
  canvas.addEventListener('pointercancel', (e) => { send('cancel', e); touches.delete(e.pointerId); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect(), unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1, { x, y } = toPoints(e), k = (view.geometry?.width ?? rect.width) / rect.width;
    input.wheel(x, y, e.deltaX * unit * k, e.deltaY * unit * k, e.timeStamp);
  }, { passive: false });
  canvas.tabIndex = 0;
  const modifiers = (e) => ({ shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
  canvas.addEventListener('keydown', (e) => { if (e.key === 'Tab' || e.key === 'Escape') return; input.key('down', e.key, e.code, modifiers(e), e.key.length === 1 ? e.key : ''); e.preventDefault(); });
  canvas.addEventListener('keyup', (e) => { if (e.key === 'Tab' || e.key === 'Escape') return; input.key('up', e.key, e.code, modifiers(e), ''); e.preventDefault(); });
  globalThis.addEventListener?.('resize', fitDevice);

  return {
    setStatusMetrics(m) { sb.metrics = m; drawStatus(); },
    /** What the engine reports about the bar: { statusBarStyle: 'light'|'dark' (the content colour), statusBarHidden: boolean }; absent keys are "not reported". */
    setStatusFromFrame(frame) { if (frame.statusBar && typeof frame.statusBar === 'object') frame = { ...frame, statusBarStyle: frame.statusBar.style === 'lightContent' ? 'light' : frame.statusBar.style === 'darkContent' ? 'dark' : frame.statusBar.style, statusBarHidden: !!frame.statusBar.hidden };   // UIKit's frames: "statusBar":{style: darkContent|lightContent, hidden}
      const was = [sb.style, sb.hidden].join(); if ('statusBarStyle' in frame) sb.style = frame.statusBarStyle; if ('statusBarHidden' in frame) sb.hidden = !!frame.statusBarHidden; sb.reported = 'statusBarHidden' in frame; if ([sb.style, sb.hidden].join() !== was) drawStatus(); return sb.reported; },
    resetStatus() { sb.style = null; sb.hidden = false; sb.reported = false; drawStatus(); },
    redrawStatus: drawStatus, compositeCanvas, get statusBar() { return view.statusBar; },
    apply, fitDevice, paintFrame, showApp, clearCanvas, canvas, screen, device, get hasFrame() { return view.hasFrame; }, get geometry() { return view.geometry; }, get frames() { return view.frames; }, state: view };
}
