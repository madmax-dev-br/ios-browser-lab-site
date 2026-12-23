// The device view: the iPhone frame on the preview stage, its system bars, the canvas the engine's frames are painted on, and input.
// It is the iOS counterpart of the Android page's src/device-view.js: the whole device is scaled to the stage with a CSS transform (fitDevice), the screen is in points,
// pointer and wheel events are converted to points and given to the engine, and the page (not the app) draws the status bar and the home indicator.
import { paint, clearBitmaps, clearLayerPool } from './engines/source-dev/host/canvas-painter.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { clearTintedCache } from './engines/source-dev/host/image-painter.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { decodeFrameInPlace } from './engines/source-dev/host/frame-codec.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { geometryFor } from './devices.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { layoutStatusBar, drawStatusBar, clockText } from './ios/status-bar.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { createGpuRenderer } from './gpu-renderer.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';

export function createDeviceView({ $, deviceState, input, onRenderer = () => {}, onPaintSkipped = () => {} }) {
  const device = $('ios-device'), screen = $('ios-screen'), canvas = $('ios-canvas'), home = $('ios-home'), stage = $('preview-stage');
  const ctx = canvas.getContext('2d');
  const view = { geometry: null, settings: null, hasFrame: false, hasPainted: false, lastFrame: null, frames: 0 };
  let clockTimer = null;
  let lastFitKey = '', cachedCanvasRect = null, cachedScreenRect = null;
  const invalidateRects = () => { cachedCanvasRect = null; cachedScreenRect = null; };
  const getCanvasRect = () => (cachedCanvasRect ??= canvas.getBoundingClientRect());
  const getScreenRect = () => (cachedScreenRect ??= screen.getBoundingClientRect());
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { invalidateRects(); fitDevice(); }) : null;
  ro?.observe(stage);
  ro?.observe(canvas);

  /** Scales the device to the stage; a zoom chosen on the stage is absolute (src/device-zoom.js), full screen and side-by-side grid always fit. */
  function fitDevice() {
    const g = view.geometry; if (!g || !stage.clientWidth) return;
    const isFull = stage.classList.contains('device-fullscreen');
    const isGrid = stage.ownerDocument.documentElement.dataset.fleetMode === 'grid';
    const slotBar = $('stage-slot-bar');
    const slotBarH = !isFull && !isGrid && slotBar && !slotBar.hidden ? (slotBar.offsetHeight || 34) + 10 : 0;
    const pad = isGrid ? 16 : (deviceState.stagePadding ?? 24);
    const padY = isGrid ? 16 : (deviceState.stagePadding ? deviceState.stagePadding / 2 : 16) + slotBarH;
    const sw = stage.clientWidth, sh = stage.clientHeight;
    const maxScale = isGrid && !isFull ? Math.min(deviceState.maxScale ?? 0.7, 0.62) : (deviceState.maxScale ?? 0.7);
    const zoom = deviceState.zoom, fits = isFull || isGrid;   // full screen and the side-by-side stage (fleet.mjs) always fit
    const available = { w: Math.max(120, sw - pad), h: Math.max(160, sh - padY) };
    const fitted = Math.min(maxScale, available.w / (g.width + 12), available.h / (g.height + 12));
    const scale = Number.isFinite(zoom) && zoom > 0 && !fits ? zoom : fitted;
    // Flex centering an odd-width/height frame in an opposite-parity stage places it at a .5px subpixel offset, blurring 1pt hairlines at 1:1 scale.
    const snapX = Math.abs(scale - 1) < 1e-3 && sw > 0 && (((sw - (g.width + 12)) & 1) !== 0) ? '-0.5px' : '0px';
    const snapY = Math.abs(scale - 1) < 1e-3 && sh > 0 && (((sh - (g.height + 12)) & 1) !== 0) ? '-0.5px' : '0px';
    const fitKey = `${g.width}|${g.height}|${sw}|${sh}|${pad}|${padY}|${maxScale}|${zoom ?? ''}|${fits ? 1 : 0}|${snapX}|${snapY}`;
    if (fitKey === lastFitKey) return;
    lastFitKey = fitKey;
    device.style.setProperty('--scale', scale.toFixed(4));
    device.style.setProperty('--snap-x', snapX);
    device.style.setProperty('--snap-y', snapY);
    invalidateRects();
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
  function apply(settings, { headlessRender = settings.headlessRender === true } = {}) {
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
    if (canvas.width !== w || canvas.height !== h) {
      // resizing a canvas clears it. With an app on screen the device keeps showing what it showed, at the same point positions, until the running app (resized, not launched again)
      // presents its first frame at the new size; no frame yet: the canvas starts empty
      let shown = null; const oldScale = view.shownScale ?? px;
      if (view.hasPainted && canvas.width && canvas.height) { shown = document.createElement('canvas'); shown.width = canvas.width; shown.height = canvas.height; shown.getContext('2d').drawImage(canvas, 0, 0); }
      canvas.width = w; canvas.height = h;
      if (shown) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(shown, 0, 0, shown.width * px / oldScale, shown.height * px / oldScale); ctx.restore(); shown.width = 0; shown.height = 0; view.resizedAt = performance.now(); }
      else { view.hasFrame = false; view.hasPainted = false; }
    }
    view.shownScale = px;
    canvas.style.width = `${g.width}px`; canvas.style.height = `${g.height}px`;
    $('screen-size').textContent = `${g.width} × ${g.height} pt · @${g.scale}x`;
    $('device-summary').textContent = `${g.width} × ${g.height} · ${settings.orientation}`;
    drawStatus();
    clearInterval(clockTimer); clockTimer = null;
    if (settings.statusClock !== 'fixed') clockTimer = setInterval(updateClock, 15000);
    invalidateRects();
    fitDevice();
    setRenderer(settings.renderer, { deferGpu: headlessRender === true });
    return g;
  }

  // ---- the renderer (Controls › Execution › Rendering): CPU (2D canvas, default) or GPU (WebGPU).
  // The GPU's result is drawn into this same canvas, so everything that reads it sees one surface. When GPU is selected and hardware WebGPU
  // is unavailable (missing, software-only fallback adapter, init failure, or lost device), rendering transparently falls back to CPU without
  // user action, recorded by name (onRenderer -> the trace).
  const rinfo = { requested: 'cpu', path: 'cpu', reason: null, adapter: null, frames: { gpu: 0, cpu: 0, headless: 0 }, cpuFrameReasons: {}, paintMs: { gpu: [], cpu: [] }, gpuStats: null };
  let gpu = null, gpuPending = null;
  const repaint = () => { if (view.lastFrame && !view.lastFrame.headless && view.hasPainted && view.geometry) paintFrame(view.lastFrame, { recount: false }); };
  function gpuFailed(why, { doRepaint = true } = {}) {
    if (!gpu) return; const r = gpu; gpu = null; rinfo.gpuStats = { ...r.stats }; try { r.destroy(); } catch { /* already lost */ }
    Object.assign(rinfo, { path: 'cpu', reason: why }); onRenderer(rinfo, 'fallback'); if (doRepaint) repaint();
  }
  async function startGpu() {
    if (gpu) return rinfo;
    if (gpuPending) { await gpuPending; return rinfo; }
    Object.assign(rinfo, { path: 'cpu', reason: 'the GPU renderer is starting: frames until it is ready are drawn on the CPU' });
    const p = gpuPending = createGpuRenderer({ onLost: (why) => gpuFailed(why), allowFallbackAdapter: false }).catch((e) => ({ ok: false, reason: `the GPU renderer could not start (${e?.message ?? e})` }));
    const res = await p;
    if (gpuPending !== p || rinfo.requested !== 'gpu') { res.renderer?.destroy(); return rinfo; }
    gpuPending = null;
    if (!res.ok) { Object.assign(rinfo, { path: 'cpu', reason: res.reason, adapter: null }); onRenderer(rinfo, 'fallback'); return rinfo; }
    gpu = res.renderer; Object.assign(rinfo, { path: 'gpu', reason: null, adapter: gpu.adapterName });
    onRenderer(rinfo, 'gpu'); repaint(); return rinfo;
  }
  async function setRenderer(mode, { deferGpu = false } = {}) {
    mode = mode === 'cpu' ? 'cpu' : 'gpu';
    if (mode === 'cpu') {
      if (mode === rinfo.requested) return rinfo;
      rinfo.requested = 'cpu';
      const r = gpu; gpu = null; gpuPending = null;
      if (r) { rinfo.gpuStats = { ...r.stats }; r.destroy(); }
      Object.assign(rinfo, { path: 'cpu', reason: null, adapter: null });
      onRenderer(rinfo, 'chosen'); repaint(); return rinfo;
    }
    if (mode === rinfo.requested && (gpu || gpuPending || (deferGpu && rinfo.reason === 'deferred while headless'))) return rinfo;
    rinfo.requested = 'gpu';
    if (deferGpu && !gpu && !gpuPending) {
      if (rinfo.reason !== 'deferred while headless') {
        Object.assign(rinfo, { path: 'cpu', reason: 'deferred while headless', adapter: null });
        onRenderer(rinfo, 'deferred');
      }
      return rinfo;
    }
    return startGpu();
  }
  const keepMs = (list, ms) => { list.push(ms); if (list.length > 240) list.shift(); };

  function setHeadlessBadge(on) {
    if (on) device.dataset.headless = 'true';
    else delete device.dataset.headless;
  }

  function noteHeadlessFrame(frame) {
    setHeadlessBadge(true);
    rinfo.frames.headless = (rinfo.frames.headless ?? 0) + 1;
    view.hasFrame = true; view.lastFrame = frame; view.frames++;
    if (settingsFps()) { const el = $('ios-fps'); el.textContent = `frame ${frame.frameNumber ?? view.frames} · headless (on-demand)`; }
  }

  /** Paints one frame (the op stream of the engine, in points). */
  function paintFrame(frame, { keepHeadlessBadge = false, recount = true } = {}) {
    decodeFrameInPlace(frame);   // a binary draw list (engine-query binaryframes=1) or rawJson becomes the frame the text path sends
    const g = view.geometry; if (!g) return;
    if (!keepHeadlessBadge) setHeadlessBadge(false);
    const t0 = performance.now(); let path = 'cpu';
    if (gpu) {
      try {
        const r = gpu.render(frame, canvas.width, canvas.height, g.scale);
        if (r.cpu) rinfo.cpuFrameReasons[r.cpu] = (rinfo.cpuFrameReasons[r.cpu] ?? 0) + 1;
        else {
          ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
          ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(r.bitmap, 0, 0); ctx.restore(); r.bitmap.close(); path = 'gpu';
        }
      } catch (e) { gpuFailed(`the GPU renderer failed on frame ${frame.frameNumber ?? view.frames + 1} (${e?.message ?? e})`, { doRepaint: false }); }
    }
    if (path === 'cpu') {
      const res = paint(ctx, frame, g.scale);
      if (res?.skipped?.length) onPaintSkipped(res.skipped);
    }
    rinfo.frames[path]++; keepMs(rinfo.paintMs[path], performance.now() - t0);
    view.hasFrame = true; view.hasPainted = true; view.lastFrame = frame;
    if (recount) view.frames++;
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
  const releaseComposite = () => { if (composite.width || composite.height) { composite.width = 0; composite.height = 0; } };
  const trim = ({ aggressive = false } = {}) => {
    clearLayerPool();
    clearTintedCache();
    releaseComposite();
    gpu?.trim?.({ aggressive });
  };
  const clearCanvas = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); view.hasFrame = false; view.hasPainted = false; view.lastFrame = null; setHeadlessBadge(false); clearBitmaps(); clearLayerPool(); clearTintedCache(); releaseComposite(); gpu?.trim?.({ aggressive: true }); };
  const dispose = () => {
    clearInterval(clockTimer); clockTimer = null;
    if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
    if (wheelRaf) { cancelAnimationFrame(wheelRaf); wheelRaf = 0; }
    ro?.disconnect();
    globalThis.removeEventListener?.('resize', onResizeOrScroll);
    globalThis.removeEventListener?.('scroll', invalidateRects, true);
    clearCanvas();
    if (gpu) { try { gpu.destroy(); } catch {} gpu = null; }
  };

  // ---- input: points in the screen's coordinate space (cached rects + rAF coalescing for zero forced layout during drag/scroll) ----
  const toPoints = (event) => {
    const rect = getCanvasRect(), g = view.geometry;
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
    const r = getCanvasRect(), s = getScreenRect(), g = view.geometry;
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
  const pendingMoves = new Map();
  let pendingHover = null, moveRaf = 0;
  const flushMoves = () => {
    moveRaf = 0;
    if (pendingMoves.size) {
      const list = [...pendingMoves.values()];
      pendingMoves.clear();
      for (const ev of list) send('move', ev);
    }
    if (pendingHover) {
      const ev = pendingHover; pendingHover = null;
      if (!touches.size) input.hover?.(toPoints(ev));
    }
  };
  const scheduleMoves = () => { if (!moveRaf) moveRaf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flushMoves) : (flushMoves(), 0); };
  let pendingWheel = null, wheelRaf = 0;
  const flushWheel = () => {
    wheelRaf = 0;
    const w = pendingWheel; pendingWheel = null;
    if (w) input.wheel(w.x, w.y, w.dx, w.dy, w.timeStamp);
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; const id = nextId(); if (id === null) return;
    invalidateRects();
    canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true });
    const two = e.altKey && e.pointerType === 'mouse' && id === 0;
    touches.set(e.pointerId, { id, mode: two ? (e.shiftKey ? 'pair' : 'mirror') : null, pivot: two ? toPoints(e) : null }); send('down', e);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId) && canvas.hasPointerCapture(e.pointerId)) { pendingMoves.set(e.pointerId, e); scheduleMoves(); }
    else if (!touches.size && input.hover) { pendingHover = e; scheduleMoves(); }
  });
  canvas.addEventListener('pointerup', (e) => { if (pendingMoves.has(e.pointerId)) { const mv = pendingMoves.get(e.pointerId); pendingMoves.delete(e.pointerId); send('move', mv); } send('up', e); touches.delete(e.pointerId); });
  canvas.addEventListener('pointercancel', (e) => { pendingMoves.delete(e.pointerId); send('cancel', e); touches.delete(e.pointerId); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = getCanvasRect(), unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1, { x, y } = toPoints(e), k = (view.geometry?.width ?? rect.width) / rect.width;
    const dx = e.deltaX * unit * k, dy = e.deltaY * unit * k;
    if (pendingWheel) { pendingWheel.x = x; pendingWheel.y = y; pendingWheel.dx += dx; pendingWheel.dy += dy; pendingWheel.timeStamp = e.timeStamp; }
    else pendingWheel = { x, y, dx, dy, timeStamp: e.timeStamp };
    if (!wheelRaf) wheelRaf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flushWheel) : (flushWheel(), 0);
  }, { passive: false });
  canvas.tabIndex = 0;
  const modifiers = (e) => ({ shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
  canvas.addEventListener('keydown', (e) => { if (e.key === 'Tab' || e.key === 'Escape') return; input.key('down', e.key, e.code, modifiers(e), e.key.length === 1 ? e.key : ''); e.preventDefault(); });
  canvas.addEventListener('keyup', (e) => { if (e.key === 'Tab' || e.key === 'Escape') return; input.key('up', e.key, e.code, modifiers(e), ''); e.preventDefault(); });
  const onResizeOrScroll = () => { invalidateRects(); fitDevice(); };
  globalThis.addEventListener?.('resize', onResizeOrScroll);
  globalThis.addEventListener?.('scroll', invalidateRects, true);

  return {
    setStatusMetrics(m) { sb.metrics = m; drawStatus(); },
    /** What the engine reports about the bar: { statusBarStyle: 'light'|'dark' (the content colour), statusBarHidden: boolean }; absent keys are "not reported". */
    setStatusFromFrame(frame) { decodeFrameInPlace(frame);   // the first reader of an engine frame: a binary draw list is decoded here, in place, for every later reader
      if (frame.statusBar && typeof frame.statusBar === 'object') frame = { ...frame, statusBarStyle: frame.statusBar.style === 'lightContent' ? 'light' : frame.statusBar.style === 'darkContent' ? 'dark' : frame.statusBar.style, statusBarHidden: !!frame.statusBar.hidden };   // UIKit's frames: "statusBar":{style: darkContent|lightContent, hidden}
      const was = [sb.style, sb.hidden].join(); if ('statusBarStyle' in frame) sb.style = frame.statusBarStyle; if ('statusBarHidden' in frame) sb.hidden = !!frame.statusBarHidden; sb.reported = 'statusBarHidden' in frame; if ([sb.style, sb.hidden].join() !== was) drawStatus(); return sb.reported; },
    resetStatus() { sb.style = null; sb.hidden = false; sb.reported = false; drawStatus(); },
    redrawStatus: drawStatus, compositeCanvas, releaseComposite, trim, dispose, get statusBar() { return view.statusBar; },
    /** The renderer chosen and the one drawing, why, its counts and the main thread's paint times (the trace and the diagnostics summary's Run info read it). */
    get renderer() { if (gpu) rinfo.gpuStats = { ...gpu.stats }; return rinfo; },
    setRenderer, get gpuRenderer() { return gpu; }, rendererReady: () => (rinfo.requested === 'gpu' && !gpu && !gpuPending && rinfo.reason === 'deferred while headless' ? startGpu() : (gpuPending ?? Promise.resolve(rinfo))),
    /** Bitmaps, images or fonts changed: the GPU renderer does not reuse what it rasterized with the old ones. */
    resourcesChanged() { gpu?.invalidate(); },
    apply, fitDevice, paintFrame, noteHeadlessFrame, setHeadlessBadge, showApp, clearCanvas, canvas, screen, device, get hasFrame() { return view.hasFrame; }, get hasPainted() { return view.hasPainted; }, get geometry() { return view.geometry; }, get frames() { return view.frames; }, state: view };
}
