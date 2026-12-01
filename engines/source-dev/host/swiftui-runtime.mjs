// Loads a SwiftUI app's reactor module (build.sh output, e.g. web/gallery.wasm) and wraps
// its exports. Shared by the browser page and the Node runner.
import { WasiShim } from './wasi-shim.mjs?b=04ca63994d35fefb61e72f2da7de241165b9d0e5';
import { hostImports } from './text-metrics.mjs?b=04ca63994d35fefb61e72f2da7de241165b9d0e5';
import { createImageAssets, imageHostImports } from './image-assets.mjs?b=04ca63994d35fefb61e72f2da7de241165b9d0e5';
import { createHostServices, hostServiceImports } from './host-services.mjs?b=04ca63994d35fefb61e72f2da7de241165b9d0e5';

const POINTER_KINDS = { down: 0, move: 1, up: 2, cancel: 3 };
// SwiftUI's DynamicTypeSize cases in order (DynamicTypeSize.allCases).
export const DYNAMIC_TYPE_SIZES = ['xSmall', 'small', 'medium', 'large', 'xLarge', 'xxLarge', 'xxxLarge',
  'accessibility1', 'accessibility2', 'accessibility3', 'accessibility4', 'accessibility5'];

// textMetrics: { measure(spec, text), metrics(spec) } (text-metrics.mjs), required: the
// module measures every Text through it. args: the app's launch arguments (after the
// program name; CommandLine.arguments in Swift), env: its environment variables.
// assets: the app's image and color assets (image-assets.mjs, from tools/xcassets.mjs).
// services: the embedder's key-value store, URL and text-input services (host-services.mjs).
export async function loadSwiftUI(source, { textMetrics, args = [], env = {}, assets = createImageAssets(), services = createHostServices(), log = () => {}, error = () => {} } = {}) {
  if (!textMetrics) throw new Error('loadSwiftUI: textMetrics is required (see text-metrics.mjs)');
  let memory = null;
  const unsupported = [];
  const wasi = new WasiShim({
    args: ['app', ...args],
    env,
    stdout: log,
    stderr: error,
    onUnsupported: (name) => {
      unsupported.push(name);
      error(`WASI call not provided by this host: ${name}`);
    },
  });
  const imports = {
    wasi_snapshot_preview1: wasi.imports,
    swiftui_host: { ...hostImports(textMetrics, () => memory), ...imageHostImports(assets, () => memory), ...hostServiceImports(services, () => memory) },
  };
  const t0 = performance.now();
  // source: a fetch Response, the module's bytes or a compiled WebAssembly.Module.
  const instance = source instanceof WebAssembly.Module
    ? await WebAssembly.instantiate(source, imports)
    : (source instanceof Response
      ? await WebAssembly.instantiateStreaming(source, imports)
      : await WebAssembly.instantiate(source, imports)).instance;
  const t1 = performance.now();
  const ex = instance.exports;
  memory = ex.memory;
  wasi.setMemory(ex.memory);
  // Runs an export and passes the module's buffered stdout/stderr lines on, also when the
  // export traps (the trap's own message is then often on stderr).
  const call = (fn) => {
    try {
      return fn();
    } finally {
      wasi.flush();
    }
  };
  call(() => ex._initialize());
  const t2 = performance.now();

  const readResult = (ptr) => {
    const len = ex.swiftui_result_length();
    const text = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ptr, len));
    return JSON.parse(text);
  };

  const sendTextInput = (id, kind, text, selectionStart, selectionEnd) => {
    const bytes = new TextEncoder().encode(text);
    return call(() => {
      const ptr = ex.swiftui_text_input_buffer(bytes.length);
      new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
      return ex.swiftui_text_input(id, kind, bytes.length, selectionStart, selectionEnd);
    }) === 1;
  };

  return {
    timings: { instantiateMs: t1 - t0, initializeMs: t2 - t1 },
    unsupportedWasiCalls: unsupported,
    assets, // the image assets the module's image_info and color_info imports answer from
    services, // the key-value store, opened URLs and text-input state (host-services.mjs)
    // The scene environment the embedder provides: colorScheme 'light' | 'dark' (the
    // page's prefers-color-scheme), displayScale device pixels per point
    // (devicePixelRatio), dynamicTypeSize one of DYNAMIC_TYPE_SIZES (the user's text size;
    // omitted: unchanged, 'large' at first). Before start() or at any time after it.
    setEnvironment({ colorScheme = 'light', displayScale = 1, dynamicTypeSize } = {}) {
      const code = { light: 0, dark: 1 }[colorScheme];
      if (code === undefined) throw new Error(`unknown color scheme ${colorScheme}`);
      if (dynamicTypeSize !== undefined) {
        const index = DYNAMIC_TYPE_SIZES.indexOf(dynamicTypeSize);
        if (index < 0) throw new Error(`unknown dynamic type size ${dynamicTypeSize} (one of ${DYNAMIC_TYPE_SIZES.join(', ')})`);
        call(() => ex.swiftui_set_dynamic_type_size(index));
      }
      call(() => ex.swiftui_set_environment(code, displayScale));
    },
    // The scene's phase: 'background' | 'inactive' | 'active' (the page hidden or shown), after start().
    setScenePhase(phase) {
      const code = { background: 0, inactive: 1, active: 2 }[phase];
      if (code === undefined) throw new Error(`unknown scene phase ${phase}`);
      if (call(() => ex.swiftui_set_scene_phase(code)) !== 0) throw new Error('swiftui_set_scene_phase: not started');
    },
    // Opens the scene with a URL (a deep link): the scene's onOpenURL actions receive it.
    openURL(url) {
      const bytes = new TextEncoder().encode(String(url));
      const status = call(() => {
        const ptr = ex.swiftui_text_input_buffer(bytes.length);
        new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
        return ex.swiftui_open_url(bytes.length);
      });
      if (status !== 0) throw new Error(`swiftui_open_url returned ${status} for ${url}`);
    },
    // The surface's safe area insets in points.
    setSafeArea({ top = 0, leading = 0, bottom = 0, trailing = 0 } = {}) {
      call(() => ex.swiftui_set_safe_area(top, leading, bottom, trailing));
    },
    // Starts the app (runs its @main App.main() once) and hosts the root view of its first
    // WindowGroup for a width x height surface (points).
    start(width, height) {
      const status = call(() => ex.swiftui_start(width, height));
      if (status !== 0) {
        throw new Error(`swiftui_start returned ${status}${status === -1 ? ' (no App or no WindowGroup to show, see stderr)' : ''}`);
      }
    },
    // One frame: run the view graph at timeMs for a width x height surface (points).
    render(width, height, timeMs) {
      const ptr = call(() => ex.swiftui_render(width, height, timeMs));
      return readResult(ptr);
    },
    // A pointer event at (x, y) points: kind 'down' | 'move' | 'up' | 'cancel', timeMs on
    // the performance.now() clock. Returns the number of events a gesture took.
    pointer(kind, x, y, timeMs) {
      const code = POINTER_KINDS[kind];
      if (code === undefined) throw new Error(`unknown pointer kind ${kind}`);
      const taken = call(() => ex.swiftui_pointer(code, x, y, timeMs));
      return taken;
    },
    // A wheel event at (x, y) points with the browser's deltas (positive = down / right),
    // timeMs on the performance.now() clock. Returns the number of events a gesture took.
    wheel(x, y, dx, dy, timeMs) {
      return call(() => ex.swiftui_wheel(x, y, dx, dy, timeMs));
    },
    // What the user typed in the focused text field `id` (services.focusedField): the field's
    // whole new text and the selection (UTF-16 offsets, as a DOM input reports them).
    // Returns whether a focused field took it.
    textInput(id, text, selectionStart = text.length, selectionEnd = selectionStart) {
      return sendTextInput(id, 0, text, selectionStart, selectionEnd);
    },
    // The return key in the focused field (onSubmit).
    submitText(id) {
      return sendTextInput(id, 1, '', 0, 0);
    },
    // The embedder's input lost the focus.
    endTextInput(id) {
      if (services.focusedField?.id === id) services.focusedField = null;
      return sendTextInput(id, 2, '', 0, 0);
    },
    // The module's linear memory size in bytes (it only grows: the high-water mark).
    memoryBytes() {
      return ex.memory.buffer.byteLength;
    },
    // Seconds after which the view graph asked to be rendered, or null if it did not ask
    // since the last render.
    nextUpdate() {
      const delay = ex.swiftui_next_update();
      return delay < 0 ? null : delay;
    },
  };
}
