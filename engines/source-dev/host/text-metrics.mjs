// Text measurement supplied to the SwiftUI module (the `swiftui_host` import module, see
// OpenSwiftUICore/View/Text/Font/WASIFont.swift). Swift breaks lines; the embedder only
// answers "how wide is this run in this font" and "what are this font's metrics".
//
// A font spec is "<css weight> <normal|italic> <point size> <family>", family one of
// system, system-serif, system-rounded, system-monospaced, custom:<name>.

// The fixed font stacks used in the browser, by family token. The same stacks are used to
// measure and to paint (canvas-painter.mjs), so the painted runs have the measured widths.
export const FONT_STACKS = {
  system: 'system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif',
  'system-serif': 'ui-serif, "New York", Georgia, "Times New Roman", serif',
  'system-rounded': 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
  'system-monospaced': 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
};

export function parseSpec(spec) {
  const [weight, style, size, ...rest] = spec.split(' ');
  return { weight: Number(weight), italic: style === 'italic', size: Number(size), family: rest.join(' ') };
}

// The CSS font shorthand of a spec, sizes in CSS px (1 point = 1 px at scale 1).
export function fontCSS(spec) {
  const f = parseSpec(spec);
  const stack = f.family.startsWith('custom:')
    ? `"${f.family.slice(7).replace(/"/g, '')}", ${FONT_STACKS.system}`
    : FONT_STACKS[f.family] ?? FONT_STACKS.system;
  return `${f.italic ? 'italic' : 'normal'} ${f.weight} ${f.size}px ${stack}`;
}

// Deterministic metrics for tests: every grapheme cluster advances 0.5 x size (0.6 x size
// at weight 600 and above); ascent 0.8 x size, descent 0.2 x size, no leading, cap height
// 0.7 x size. Layout expectations follow exactly from these numbers.
export const fakeTextMetrics = {
  name: 'fake (0.5em advance per character, 0.6em at weight >= 600)',
  measure(spec, text) {
    const f = parseSpec(spec);
    const count = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length;
    return count * f.size * (f.weight >= 600 ? 0.6 : 0.5);
  },
  metrics(spec) {
    const { size } = parseSpec(spec);
    return { ascent: 0.8 * size, descent: 0.2 * size, leading: 0, capHeight: 0.7 * size };
  },
};

// Metrics from a 2D canvas measureText (OffscreenCanvas when available; no DOM needed, so
// it also works in a Worker).
export function canvasTextMetrics() {
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(1, 1)
    : document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const setFont = (spec) => {
    const css = fontCSS(spec);
    if (ctx.font !== css) ctx.font = css;
  };
  return {
    name: 'canvas measureText',
    measure(spec, text) {
      setFont(spec);
      return ctx.measureText(text).width;
    },
    metrics(spec) {
      setFont(spec);
      const m = ctx.measureText('Hg');
      const h = ctx.measureText('H');
      return {
        ascent: m.fontBoundingBoxAscent,
        descent: m.fontBoundingBoxDescent,
        leading: 0, // a canvas does not report a line gap
        capHeight: h.actualBoundingBoxAscent,
      };
    },
  };
}

// The `swiftui_host` import object for a wasm instance whose memory `getMemory()` returns.
export function hostImports(textMetrics, getMemory) {
  const decoder = new TextDecoder();
  const str = (ptr, len) => decoder.decode(new Uint8Array(getMemory().buffer, ptr, len));
  return {
    measure_text(specPtr, specLen, textPtr, textLen) {
      return textMetrics.measure(str(specPtr, specLen), str(textPtr, textLen));
    },
    font_metrics(specPtr, specLen, out) {
      const m = textMetrics.metrics(str(specPtr, specLen));
      const view = new DataView(getMemory().buffer, out, 32);
      [m.ascent, m.descent, m.leading, m.capHeight].forEach((v, i) => view.setFloat64(8 * i, v, true));
    },
  };
}
