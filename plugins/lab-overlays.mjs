// Device-viewport overlay manager for extensions (`lab.overlay.open`, `lab.overlay.list`).
export const OVERLAY_LIMITS = Object.freeze({ perOwner: 4, total: 12, htmlBytes: 256 * 1024 });

function buildOverlaySrcdoc(html, overlayId) {
  const bridge = `<script>
    window.labOverlayId = ${JSON.stringify(overlayId)};
    window.lab = window.lab || {};
    window.lab.postMessage = (data) => parent.postMessage({ source: 'ios-lab-overlay', overlayId: window.labOverlayId, data }, '*');
    window.addEventListener('message', (e) => {
      if (e.data && e.data.source === 'ios-lab-overlay-host' && e.data.overlayId === window.labOverlayId) {
        if (typeof window.onLabMessage === 'function') window.onLabMessage(e.data.data);
      }
    });
  <\/script>`;
  const content = String(html ?? '');
  if (/<head[\s>]/i.test(content)) return content.replace(/<head([\s>])/i, `<head$1${bridge}`);
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;overflow:hidden;}</style>${bridge}</head><body>${content}</body></html>`;
}

export class OverlayManager {
  #overlays = new Map();
  #nextId = 1;
  #container = null;
  #onMessage = null;
  #onClosed = null;

  constructor({ onMessage = null, onClosed = null } = {}) {
    this.#onMessage = onMessage;
    this.#onClosed = onClosed;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('message', (ev) => {
        if (ev.data?.source !== 'ios-lab-overlay') return;
        const ov = this.#overlays.get(ev.data.overlayId);
        if (!ov) return;
        this.#onMessage?.({ owner: ov.owner, id: ov.id, data: ev.data.data });
      });
    }
  }

  mount(container) {
    this.#container = container ?? null;
    this.#render();
  }

  open({ owner, title = 'Overlay', html = '', x = 0, y = 0, width = 100, height = 100, unit = 'percent', interactive = false }) {
    const htmlStr = String(html ?? '');
    if (htmlStr.length > OVERLAY_LIMITS.htmlBytes) {
      throw Object.assign(new Error('Overlay HTML exceeds 256 KiB limit.'), { code: 'limit' });
    }
    if (this.#overlays.size >= OVERLAY_LIMITS.total) {
      throw Object.assign(new Error(`Overlay limit (${OVERLAY_LIMITS.total}) reached.`), { code: 'limit' });
    }
    let ownerCount = 0;
    for (const o of this.#overlays.values()) if (o.owner === owner) ownerCount++;
    if (ownerCount >= OVERLAY_LIMITS.perOwner) {
      throw Object.assign(new Error(`Extension may open at most ${OVERLAY_LIMITS.perOwner} overlays.`), { code: 'limit' });
    }
    const id = `ov_${this.#nextId++}`;
    const entry = {
      id,
      owner,
      title: String(title || 'Overlay').slice(0, 60),
      html: htmlStr,
      x: Number(x) || 0,
      y: Number(y) || 0,
      width: Number(width) || 100,
      height: Number(height) || 100,
      unit: unit === 'px' || unit === 'pt' ? unit : 'percent',
      interactive: interactive === true,
      iframe: null,
    };
    this.#overlays.set(id, entry);
    this.#render();
    return this.#summarize(entry);
  }

  postMessage({ owner, id, data }) {
    const entry = this.#overlays.get(String(id ?? ''));
    if (!entry) throw Object.assign(new Error(`Unknown overlay id: ${id}`), { code: 'not-found' });
    if (owner !== undefined && entry.owner !== owner) {
      throw Object.assign(new Error('Overlay belongs to another extension.'), { code: 'forbidden' });
    }
    entry.iframe?.contentWindow?.postMessage({ source: 'ios-lab-overlay-host', overlayId: entry.id, data }, '*');
    return { ok: true };
  }

  close({ owner, id }) {
    const entry = this.#overlays.get(String(id ?? ''));
    if (!entry) return { closed: false };
    if (owner !== undefined && entry.owner !== owner) {
      throw Object.assign(new Error('Overlay belongs to another extension.'), { code: 'forbidden' });
    }
    this.#overlays.delete(entry.id);
    this.#render();
    this.#onClosed?.({ owner: entry.owner, id: entry.id });
    return { closed: true, id: entry.id };
  }

  clearOwner(owner) {
    let count = 0;
    for (const [id, o] of this.#overlays.entries()) {
      if (o.owner !== owner) continue;
      this.#overlays.delete(id);
      count++;
      this.#onClosed?.({ owner, id });
    }
    if (count) this.#render();
    return count;
  }

  list(owner = null) {
    const out = [];
    for (const o of this.#overlays.values()) {
      if (owner && o.owner !== owner) continue;
      out.push(this.#summarize(o));
    }
    return out;
  }

  #summarize(o) {
    return { id: o.id, owner: o.owner, title: o.title, x: o.x, y: o.y, width: o.width, height: o.height, unit: o.unit, interactive: o.interactive };
  }

  #render() {
    if (!this.#container) return;
    this.#container.replaceChildren();
    for (const entry of this.#overlays.values()) {
      const wrap = document.createElement('div');
      wrap.dataset.labOverlay = entry.id;
      const u = entry.unit === 'percent' ? '%' : 'px';
      wrap.style.cssText = `position:absolute;left:${entry.x}${u};top:${entry.y}${u};width:${entry.width}${u};height:${entry.height}${u};pointer-events:${entry.interactive ? 'auto' : 'none'};z-index:18;overflow:hidden;`;
      const iframe = document.createElement('iframe');
      iframe.sandbox = 'allow-scripts';
      iframe.srcdoc = buildOverlaySrcdoc(entry.html, entry.id);
      iframe.style.cssText = 'width:100%;height:100%;border:0;background:transparent;';
      entry.iframe = iframe;
      wrap.appendChild(iframe);
      this.#container.appendChild(wrap);
    }
  }
}
