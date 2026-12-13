// Draggable widget helper & drag/drop arbiter for extension panels, tabs, and overlays (mirrors apk-web/src/lab-drag.js).
const activeDrags = new Map();

export function makeDraggable(el, opts = {}) {
  if (!el || typeof el.addEventListener !== 'function') return () => {};
  const handle = opts.handle || el;
  let dragging = false;
  let startX = 0, startY = 0, origLeft = 0, origTop = 0;

  const onDown = (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    dragging = true;
    startX = ev.clientX;
    startY = ev.clientY;
    const rect = el.getBoundingClientRect();
    origLeft = el.offsetLeft || rect.left;
    origTop = el.offsetTop || rect.top;
    try { handle.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
    activeDrags.set(el, { payload: typeof opts.data === 'function' ? opts.data() : opts.data ?? null, el });
    opts.onStart?.({ x: ev.clientX, y: ev.clientY, left: origLeft, top: origTop, event: ev });
  };

  const onMove = (ev) => {
    if (!dragging) return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    const nextLeft = origLeft + dx;
    const nextTop = origTop + dy;
    if (opts.move !== false) {
      el.style.left = `${nextLeft}px`;
      el.style.top = `${nextTop}px`;
    }
    opts.onMove?.({ x: ev.clientX, y: ev.clientY, dx, dy, left: nextLeft, top: nextTop, event: ev });
  };

  const finish = (ev, cancelled = false) => {
    if (!dragging) return;
    dragging = false;
    try { handle.releasePointerCapture?.(ev.pointerId); } catch { /* ignore */ }
    const dragEntry = activeDrags.get(el);
    activeDrags.delete(el);
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    opts.onEnd?.({ x: ev.clientX, y: ev.clientY, dx, dy, cancelled, payload: dragEntry?.payload ?? null, event: ev });
  };

  const onUp = (ev) => finish(ev, false);
  const onCancel = (ev) => finish(ev, true);

  handle.addEventListener('pointerdown', onDown);
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onCancel);

  return () => {
    activeDrags.delete(el);
    handle.removeEventListener('pointerdown', onDown);
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onCancel);
  };
}

export function installDropTarget(el, { accepts, onDrop, onHover } = {}) {
  if (!el || typeof el.addEventListener !== 'function') return () => {};
  const matches = (entry) => (typeof accepts === 'function' ? accepts(entry.payload) : true);
  const onMove = (ev) => {
    const active = [...activeDrags.values()][0];
    if (!active || !matches(active)) return;
    onHover?.({ x: ev.clientX, y: ev.clientY, payload: active.payload });
  };
  const onUp = (ev) => {
    const active = [...activeDrags.values()][0];
    if (!active || !matches(active)) return;
    const rect = el.getBoundingClientRect();
    onDrop?.({
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      payload: active.payload,
    });
  };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  return () => {
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
  };
}
