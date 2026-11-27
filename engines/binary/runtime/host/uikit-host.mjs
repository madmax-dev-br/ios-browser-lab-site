// Host functions of the lab's UIKit (the C symbols `uikit_host_*` UIKit.framework leaves undefined; the loader binds
// them by flat lookup, as SwiftUI's swiftui_host_*). Same providers as ../../abi/host-additions/swiftui-host.mjs, so a
// SwiftUI app hosting UIKit views measures and paints text and images the same way on both sides.
// Interface of a lab function: (process, cpu) => result, integer arguments in cpu.x[i], doubles in cpu.getD(i).
//
// options:
//   textMetrics  { measure(spec, text), metrics(spec) }   (default: the deterministic fake metrics of the wasm route's tests)
//   surface      { width, height, scale, scheme }          (default 402 x 874 @3x light: the lab's device screen)
//   images       { image(name, scale, dark) -> [id, pw, ph, scale, template, ...] | null, color(name, dark) -> [r, g, b, a] | null }
//   openURL      (url) => boolean: the embedder opens (or refuses) a URL the app asked UIApplication to open; default: refused
//   onEvent      (kind, detail) => void: every reported event (pasteboard writes, haptics, symbol placeholders, unsupported
//                APIs, layout reports); they are also kept in ctx.uikitEvents
import { fakeTextMetrics } from '../../../source-dev/host/text-metrics.mjs';
import { BLOCKED } from '../engine/cpu.js';

const dec = new TextDecoder();

export function uikitHost(process, ctx, options = {}) {
  const metrics = options.textMetrics ?? fakeTextMetrics;
  const surface = () => ({ width: 402, height: 874, scale: 3, scheme: 'light', safe: [62, 0, 34, 0], ...(typeof options.surface === 'function' ? options.surface() : options.surface) });
  const mem = () => process.memory;
  const str = (ptr, len) => dec.decode(mem().bytes(Number(ptr), Number(len)).slice());
  const out8 = (ptr, values) => values.forEach((v, i) => mem().setFloat64(Number(ptr) + 8 * i, v));
  const events = (ctx.uikitEvents ??= []);
  const report = (kind, detail) => { events.push({ kind, detail }); options.onEvent?.(kind, detail); };
  const lib = Object.create(null);
  lib._uikit_host_screen = (p, c) => { const s = surface(); out8(c.x[0], [s.width, s.height, s.scale, s.scheme === 'dark' ? 1 : 0, ...s.safe]); return 0; };
  lib._uikit_host_measure_text = (p, c) => ({ double: metrics.measure(str(c.x[0], c.x[1]), str(c.x[2], c.x[3])) });
  lib._uikit_host_font_metrics = (p, c) => { const m = metrics.metrics(str(c.x[0], c.x[1])); out8(c.x[2], [m.ascent, m.descent, m.leading, m.capHeight]); return 0; };
  lib._uikit_host_event = (p, c) => {
    const kind = str(c.x[0], c.x[1]); let detail; try { detail = JSON.parse(str(c.x[2], c.x[3])); } catch { detail = str(c.x[2], c.x[3]); }
    report(kind, detail); return 0;
  };
  lib._uikit_host_open_url = (p, c) => {
    const url = str(c.x[0], c.x[1]); const ok = !!options.openURL?.(url);
    report('openURL', { url, opened: ok }); return ok ? 1 : 0;
  };
  lib._uikit_host_image_info = (p, c) => {
    const r = options.images?.image?.(str(c.x[0], c.x[1]), c.getD(0), Number(c.x[2]) !== 0) ?? null;
    if (!r) return 0; out8(c.x[3], r); return 1;
  };
  lib._uikit_host_color_info = (p, c) => {
    const r = options.images?.color?.(str(c.x[0], c.x[1]), Number(c.x[2]) !== 0) ?? null;
    if (!r) return 0; out8(c.x[3], r); return 1;
  };
  // A pure-UIKit app's main loop (UIApplication.m pump): the same event buffer and kinds as swiftui-host.mjs's
  // swiftui_host_next_event (frame 0, pointer 1, wheel 2, environment 3, safe area 4, text input 5, wait 6, quit -1).
  // options.events (pull) / options.bindPost (push) / options.onFrame(json, timeMs, process) -> stop, as there.
  const buffer = options.eventBuffer ?? [];   // eventBuffer: one array shared with the SwiftUI host, so either main loop takes the same events
  const pull = typeof options.events === 'function' ? options.events : null;
  if (!pull && !options.bindPost) buffer.push({ kind: 'frame', timeMs: 0 }, { kind: 'quit' });
  options.bindPost?.(e => { buffer.push(e); });
  lib._uikit_host_next_event = (p, c) => {
    const nextUpdate = c.getD(0);
    const ready = () => { if (!buffer.length && pull) { const x = pull({ nextUpdate }); if (x) buffer.push(x); } return buffer.length > 0; };
    const r = p.waitForEmbedder(c, ready, { what: 'uikit_host_next_event' });
    if (r === BLOCKED) return r;
    const e = buffer.shift();
    if (!e || e.kind === 'quit') return -1n;
    switch (e.kind) {
    case 'frame': out8(c.x[0], [e.timeMs]); return 0;
    case 'pointer': out8(c.x[0], [{ down: 0, move: 1, up: 2, cancel: 3 }[e.phase] ?? e.phase, e.x, e.y, e.timeMs]); return 1;
    case 'wheel': out8(c.x[0], [e.x, e.y, e.dx, e.dy, e.timeMs]); return 2;
    case 'environment':
      if (e.scheme && options.surface && typeof options.surface === 'object') options.surface = { ...options.surface, scheme: e.scheme, scale: e.scale ?? options.surface.scale };
      out8(c.x[0], [e.scheme === 'dark' ? 1 : 0, e.scale ?? 3, -1]); return 3;
    case 'safeArea': out8(c.x[0], e.safe); return 4;
    case 'wait': out8(c.x[0], [e.ms ?? 16]); return 6;
    case 'textInput': {   // as swiftui-host.mjs: { id, input: 'text'|'submit'|'blur' (or 0/1/2), text, selectionStart, selectionEnd }
      const bytes = new TextEncoder().encode(e.text ?? ''); pendingText = bytes;
      const kind = typeof e.input === 'number' ? e.input : ({ text: 0, submit: 1, blur: 2 })[e.input ?? 'text'];
      const len = (e.text ?? '').length;
      out8(c.x[0], [e.id, kind, e.selectionStart ?? len, e.selectionEnd ?? len, bytes.length]); return 5;
    }
    default: report('unsupported', { api: `host event ${e.kind}` }); return 7;
    }
  };
  // text input through the embedder's input element: the same services as SwiftUI's (host-services.mjs textInput)
  let pendingText = new Uint8Array(0);
  const services = options.services ?? (ctx.swiftuiServices ??= null) ?? null;
  const textInput = options.textInput ?? services?.textInput ?? null;
  lib._uikit_host_text_input_focus = (p, c) => {
    const flags = Number(c.x[1]);
    const field = { id: Number(c.x[0]), rect: { x: c.getD(0), y: c.getD(1), w: c.getD(2), h: c.getD(3) }, flags, text: str(c.x[2], c.x[3]) };
    report('textInputFocus', field); textInput?.focus?.(field.id, field.rect, { secure: (flags & 1) !== 0, submitLabel: (flags >> 4) & 0xf, keyboardType: (flags >> 8) & 0xff, multiline: (flags & 65536) !== 0 }, field.text);
    return 0;
  };
  lib._uikit_host_text_input_blur = (p, c) => { report('textInputBlur', { id: Number(c.x[0]) }); textInput?.blur?.(Number(c.x[0])); return 0; };
  lib._uikit_host_text_input_copy = (p, c) => { const n = Math.min(Number(c.x[1]), pendingText.length); if (n) mem().copyIn(Number(c.x[0]), pendingText.subarray(0, n)); return 0; };
  lib._uikit_host_present = (p, c) => {
    const json = str(c.x[0], c.x[1]), t = c.getD(0);
    (ctx.uikitFrames ??= []).push({ timeMs: t });
    return options.onFrame?.(json, t, process) ? 1 : 0;
  };
  return { name: '/lab/uikit-host', lookup(symbol) { return typeof lib[symbol] === 'function' ? process.hostEntry('uikit-host ' + symbol, lib[symbol]) : null; } };
}

/** launch()'s extraHle entry for the UIKit host. */
export function uikitHle(options = {}) {
  return [{ name: '/lab/uikit-host', create: (process, ctx) => uikitHost(process, ctx, options) }];
}

export const UIKIT_HOST_FUNCTIONS = ['_uikit_host_screen', '_uikit_host_measure_text', '_uikit_host_font_metrics', '_uikit_host_event',
  '_uikit_host_open_url', '_uikit_host_image_info', '_uikit_host_color_info', '_uikit_host_next_event', '_uikit_host_present',
  '_uikit_host_text_input_focus', '_uikit_host_text_input_blur', '_uikit_host_text_input_copy'];
