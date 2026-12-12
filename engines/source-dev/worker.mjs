// DEVELOPMENT ENGINE ONLY. Runs a SwiftUI program compiled from source by the existing source route (a reactor .wasm built by ios-swiftui/build.sh) so the
// page's device view, input, panels and frame painting can be exercised today. It does NOT run the dropped app: the dropped bundle is never executed by it, and
// everything it reports is labelled "source-built module".
//
// Speaks the Worker protocol of ../../engine-api.mjs. The host files in ./host are copies of ios-swiftui/web/*.mjs (tools/sync-source-dev.sh).
import { loadSwiftUI } from './host/swiftui-runtime.mjs?b=66ef716e15b9eac8adf8576e8c30842ab3ee1f56';
import { canvasTextMetrics } from './host/text-metrics.mjs?b=66ef716e15b9eac8adf8576e8c30842ab3ee1f56';

const emit = (event, data) => self.postMessage({ event, data });
const log = (stream) => (message) => emit('log', { stream, level: stream === 'stderr' ? 'error' : 'default', message: String(message), time: performance.now(), subsystem: 'source-built module' });

let swiftui = null, device = null, started = false, scheduled = null, frames = 0, loaded = null, headlessRender = false;
const notApplied = new Set();   // what the module cannot take, reported once each
const reportNotApplied = (what) => {
  if (notApplied.has(what)) return; notApplied.add(what);
  emit('diagnostics', { unsupported: [{ kind: 'environment', name: what, where: 'source-built module has no entry for it' }], tolerated: [], summary: `source-built module: ${what} is not applied` });
};

const clock = (page) => (page && page.origin !== undefined ? page.origin + page.timeStamp - performance.timeOrigin : performance.now());

function renderFrame({ force = false } = {}) {
  scheduled = null;
  if (!swiftui || !started) return;
  try {
    const t0 = performance.now();
    const frame = swiftui.render(device.widthPt, device.heightPt, t0);
    frames++;
    emit('frame', { ...frame, ...(headlessRender && !force ? { headless: true } : {}), width: device.widthPt, height: device.heightPt, renderMs: performance.now() - t0, frameNumber: frames });
    if (frame.nextUpdate !== null && frame.nextUpdate !== undefined) requestRender(frame.nextUpdate);
    else emit('state', { state: 'idle', text: 'Idle: the view graph asks for no further update' });
  } catch (error) {
    started = false;
    emit('exit', { reason: 'crash', message: `render failed: ${error?.message ?? error}`, where: String(error?.stack ?? '').split('\n').slice(0, 4).join(' | ') });
  }
}
function requestRender(delaySeconds = 0) {
  if (scheduled !== null || !started) return;
  const ms = headlessRender && frames > 0 && delaySeconds * 1000 < 150 ? Math.max(150, delaySeconds * 1000) : Math.max(0, delaySeconds * 1000);
  scheduled = setTimeout(renderFrame, ms);
}
const afterInput = () => { if (swiftui) { const next = swiftui.nextUpdate(); if (next !== null) requestRender(next); } };

const handlers = {
  async available() { return { ok: true, missing: [] }; },
  async loadApp({ url, bytes, name = 'module', args = [] }) {
    emit('state', { state: 'loading', text: `Loading the source-built module ${name}…` });
    let source;
    if (bytes) source = bytes;
    else {
      const response = await fetch(url);
      if (!response.ok) throw Object.assign(new Error(`cannot fetch ${url}: HTTP ${response.status}. Build it with ios-swiftui/build.sh or choose a .wasm file.`), { name: 'ModuleNotFound' });
      source = response;
    }
    swiftui = await loadSwiftUI(source, { textMetrics: canvasTextMetrics(), args, log: log('stdout'), error: log('stderr') });
    loaded = { name, args, timings: swiftui.timings };
    return {
      kind: 'source-built-module', notAnApp: true, name, args, instantiateMs: swiftui.timings.instantiateMs, initializeMs: swiftui.timings.initializeMs,
      note: 'A SwiftUI program compiled from source for the development engine. It is not an iOS app bundle and not the app that was dropped.',
    };
  },
  async start(config) {
    if (!swiftui) throw new Error('source-built module: no module loaded');
    device = config;
    headlessRender = config?.headlessRender === true;
    swiftui.setEnvironment({ colorScheme: config.appearance, displayScale: config.scale });
    swiftui.setSafeArea(config.safeArea);
    emit('state', { state: 'starting', text: 'Starting the source-built module…' });
    swiftui.start(config.widthPt, config.heightPt);
    started = true;
    emit('log', { stream: 'oslog', level: 'info', subsystem: 'source-built module', category: 'start', message: `started ${loaded.name} ${loaded.args.join(' ')} on a ${config.widthPt} x ${config.heightPt} pt surface at ${config.scale}x (instantiate ${loaded.timings.instantiateMs.toFixed(1)} ms)`, time: performance.now() });
    emit('state', { state: 'running', text: 'Running (source-built module, not the dropped app)' });
    renderFrame();
  },
  setDevice(config) {
    device = config;
    if (!swiftui) return;
    swiftui.setEnvironment({ colorScheme: config.appearance, displayScale: config.scale }); swiftui.setSafeArea(config.safeArea);
    if (config.reduceMotion) reportNotApplied('Reduce Motion'); if (config.dynamicType !== 'large') reportNotApplied(`Dynamic Type ${config.dynamicType}`);
    requestRender(0);
  },
  setEnvironment(env) {
    if (!swiftui) return;
    if (env.appearance) { swiftui.setEnvironment({ colorScheme: env.appearance, displayScale: device?.scale ?? 1 }); requestRender(0); }
    if (env.reduceMotion) reportNotApplied('Reduce Motion');
    if (env.dynamicType && env.dynamicType !== 'large') reportNotApplied(`Dynamic Type ${env.dynamicType}`);
    if (env.locale && env.locale !== 'en_US') reportNotApplied(`locale ${env.locale}`);
  },
  pointer({ kind, x, y, timeStamp, origin, id = 0 }) { if (!swiftui || !started || id > 0) return;   // one pointer: a second touch is not delivered
    swiftui.pointer(kind, x, y, clock({ origin, timeStamp })); afterInput(); },
  wheel({ x, y, dx, dy, timeStamp, origin }) { if (!swiftui || !started) return; swiftui.wheel(x, y, dx, dy, clock({ origin, timeStamp })); afterInput(); },
  key() { reportNotApplied('keyboard input (the module has no key entry point)'); },
  setHeadless({ enabled }) {
    headlessRender = enabled === true;
    if (!headlessRender && started && swiftui) renderFrame({ force: true });
    return { headlessRender, loaded: !!swiftui };
  },
  renderFrame() {
    if (!swiftui || !started) return null;
    renderFrame({ force: true });
    return { frameNumber: frames, headless: false };
  },
  async stop() { started = false; headlessRender = false; if (scheduled !== null) clearTimeout(scheduled); scheduled = null; emit('exit', { reason: 'stopped' }); },
};

self.onmessage = async ({ data }) => {
  const { id, op, args } = data;
  const handler = handlers[op];
  try {
    if (!handler) throw new Error(`source-dev engine: unknown operation ${op}`);
    const value = await handler(args);
    if (id !== undefined) self.postMessage({ id, ok: true, value });
  } catch (error) {
    if (id !== undefined) self.postMessage({ id, ok: false, error: { name: error?.name ?? 'Error', message: error?.message ?? String(error), missing: error?.missing } });
    else emit('exit', { reason: 'error', message: `${op}: ${error?.message ?? error}` });
  }
};
