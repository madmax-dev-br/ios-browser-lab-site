// Upgraded element & bounds highlighter for page extensions (mirrors apk-web/src/lab-highlight.js).
export const HIGHLIGHT_LIMITS = Object.freeze({ perOwner: 32, defaultDurationMs: 4000, maxDurationMs: 60000 });

export class HighlightController {
  #entries = new Map(); // owner -> { boxes: [], timer, expiresAt }
  #onChange = null;

  constructor({ onChange = null } = {}) {
    this.#onChange = onChange;
  }

  set({ owner = 'extension', boxes = [], color = '#ff5722', label = null, padding = 0, durationMs = HIGHLIGHT_LIMITS.defaultDurationMs }) {
    const prev = this.#entries.get(owner);
    if (prev?.timer) clearTimeout(prev.timer);

    const pad = Math.max(-20, Math.min(48, Number(padding) || 0));
    const capped = (Array.isArray(boxes) ? boxes : []).slice(0, HIGHLIGHT_LIMITS.perOwner).map((b) => {
      const x = (Number(b.x) || 0) - pad;
      const y = (Number(b.y) || 0) - pad;
      const w = Math.max(0, (Number(b.width) || 0) + pad * 2);
      const h = Math.max(0, (Number(b.height) || 0) + pad * 2);
      const lbl = label === true
        ? (b.label ?? b.text ?? b.role ?? `${Math.round(b.width ?? 0)}×${Math.round(b.height ?? 0)}`)
        : typeof label === 'string'
          ? label
          : (b.label ?? null);
      return { x, y, width: w, height: h, color: b.color || color, label: lbl };
    });

    if (!capped.length) {
      this.#entries.delete(owner);
      this.#emit();
      return { count: 0 };
    }

    const ms = durationMs === 0 || durationMs === null
      ? 0
      : Math.max(200, Math.min(HIGHLIGHT_LIMITS.maxDurationMs, Number(durationMs) || HIGHLIGHT_LIMITS.defaultDurationMs));
    const timer = ms > 0 ? setTimeout(() => { this.clear(owner); }, ms) : null;
    this.#entries.set(owner, { boxes: capped, timer });
    this.#emit();
    return { count: capped.length };
  }

  clear(owner) {
    const prev = this.#entries.get(owner);
    if (!prev) return false;
    if (prev.timer) clearTimeout(prev.timer);
    this.#entries.delete(owner);
    this.#emit();
    return true;
  }

  clearAll() {
    for (const e of this.#entries.values()) if (e.timer) clearTimeout(e.timer);
    this.#entries.clear();
    this.#emit();
  }

  allBoxes() {
    const out = [];
    for (const e of this.#entries.values()) out.push(...e.boxes);
    return out;
  }

  #emit() {
    this.#onChange?.(this.allBoxes());
  }
}
