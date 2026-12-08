// "Show layout bounds" (Controls › Debugging › Developer options): an overlay of the page, over the device screen, with the outline of every element of the
// current frame. The geometry is the frame's own draw list (frameElements below: the bounds of each text, shape, path and image command, its transform applied), in points;
// the overlay is one SVG in the screen's own coordinate space (viewBox = the screen in points), so it scales with the device at any zoom and device and the strokes
// stay one screen pixel thick. It reads the frame, never writes it: the app's canvas and the pixels the engine sent are untouched. Off: nothing is built or read.

const NS = 'http://www.w3.org/2000/svg';
const COLORS = { text: '#2f7bff', image: '#ff8a00', view: '#e0245e' };
const MAX_ELEMENTS = 600;
const LEAVES = new Set(['text', 'rect', 'roundedRect', 'rrect', 'ellipse', 'image', 'symbolPlaceholder', 'bitmap', 'path', 'stroke']);

/** The bounds of a path's points ('d': 0 move / 1 line (x y), 2 quad (4), 3 cubic (6), 4 close; control points included, as a bounding box of the points). */
function pathBox(d) {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (let i = 0; i < d.length;) {
    const n = d[i] === 0 || d[i] === 1 ? 2 : d[i] === 2 ? 4 : d[i] === 3 ? 6 : 0;
    for (let k = 0; k < n; k += 2) { const x = d[i + 1 + k], y = d[i + 2 + k]; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
    i += 1 + n;
  }
  return Number.isFinite(l) ? { x: l, y: t, w: r - l, h: b - t } : null;
}

/**
 * The elements of a frame's draw list (the command shapes of canvas-painter.mjs): one per sized leaf command (text, rect, roundedRect, ellipse, image, bitmap, path, stroke), its
 * bounds in screen points with the command's own transform applied: { key: 'cmd:<index>', kind: 'text' | 'image' | 'view', bounds: { left, top, right, bottom } }. A text command's
 * box is from its baseline: x, y - ascent, advance width w, ascent + descent. Clips and layers are not applied (a clipped element is outlined whole).
 */
export function frameElements(frame) {
  const cmds = frame?.commands, out = [];
  if (!Array.isArray(cmds)) return out;
  for (let i = 0; i < cmds.length && out.length < MAX_ELEMENTS; i++) {
    const c = cmds[i];
    if (!c || !LEAVES.has(c.kind)) continue;
    let box;
    if (c.kind === 'text') box = { x: c.x, y: c.y - (c.ascent ?? c.size ?? 15), w: c.w, h: (c.ascent ?? c.size ?? 15) + (c.descent ?? 0) };
    else if (Array.isArray(c.d)) box = pathBox(c.d);
    else box = { x: c.x, y: c.y, w: c.w, h: c.h };
    if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) continue;
    const [a = 1, b = 0, cc = 0, d = 1, tx = 0, ty = 0] = Array.isArray(c.transform) ? c.transform : [];
    const xs = [], ys = [];
    for (const [px, py] of [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) { xs.push(a * px + cc * py + tx); ys.push(b * px + d * py + ty); }
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    if (!(right - left > 0) || !(bottom - top > 0)) continue;
    out.push({ key: `cmd:${i}`, kind: c.kind === 'text' ? 'text' : c.kind === 'image' || c.kind === 'bitmap' || c.kind === 'symbolPlaceholder' ? 'image' : 'view', command: c.kind, bounds: { left, top, right, bottom } });
  }
  return out;
}

/** What a frame can give: { ok, elements, note } — `note` says by name why there is nothing to outline. */
export function layoutBoundsOf(frame) {
  if (!frame) return { ok: false, elements: [], note: 'No frame yet: the outlines appear with the app\'s first frame.' };
  if (!Array.isArray(frame.commands)) return { ok: false, elements: [], note: 'This frame carries no draw list (no element geometry), so there is nothing to outline.' };
  const elements = frameElements(frame);
  if (!elements.length) return { ok: false, elements, note: 'This frame\'s draw list has no text, shape or image with a size: nothing to outline.' };
  return { ok: true, elements, note: `${elements.length} element${elements.length === 1 ? '' : 's'} outlined: the bounds of each drawn text, shape, path and image of the frame (a container view that draws nothing has no bounds in a frame; the Layout tab lists UIKit views; clips are not applied). Blue text, orange image, pink shape.` };
}

export function createLayoutBoundsOverlay({ screen, getGeometry, noteEl = null }) {
  let svg = null, enabled = false, lastNote = '';
  const setNote = (text) => { if (noteEl && text !== lastNote) { lastNote = text; noteEl.textContent = text; noteEl.hidden = !text; } };
  function ensure() {
    if (svg) return svg;
    svg = document.createElementNS(NS, 'svg');
    svg.id = 'ios-layout-bounds'; svg.setAttribute('class', 'ios-layout-bounds'); svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('preserveAspectRatio', 'none');
    screen.append(svg);
    return svg;
  }
  /** Draws the outlines of `frame` (null clears them). Does nothing, and builds nothing, while the option is off. */
  function sync(frame) {
    if (!enabled) return;
    const g = getGeometry(), root = ensure();
    if (!g) { root.replaceChildren(); return; }
    root.setAttribute('viewBox', `0 0 ${g.width} ${g.height}`);
    const r = layoutBoundsOf(frame);
    setNote(r.note);
    const rects = r.elements.map((e) => {
      const rect = document.createElementNS(NS, 'rect');
      const { left, top, right, bottom } = e.bounds;
      rect.setAttribute('x', String(left)); rect.setAttribute('y', String(top)); rect.setAttribute('width', String(right - left)); rect.setAttribute('height', String(bottom - top));
      rect.setAttribute('fill', 'none'); rect.setAttribute('stroke', COLORS[e.kind] ?? COLORS.view); rect.setAttribute('stroke-width', '1'); rect.setAttribute('vector-effect', 'non-scaling-stroke');
      rect.dataset.key = e.key; rect.dataset.kind = e.kind;
      return rect;
    });
    root.replaceChildren(...rects);
  }
  return {
    /** Turns the option on or off; on draws `frame` at once, off removes the overlay. */
    setEnabled(on, frame = null) {
      const next = !!on; if (next === enabled) { if (next) sync(frame); return; }
      enabled = next;
      if (enabled) { sync(frame); if (!frame) setNote(layoutBoundsOf(null).note); }
      else { svg?.remove(); svg = null; setNote(''); }
    },
    /** The screen size changed: the old outlines no longer fit, so they are dropped until the next frame arrives. */
    clear() { svg?.replaceChildren(); },
    sync,
    get enabled() { return enabled; },
  };
}
