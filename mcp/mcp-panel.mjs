// Controls › Extensions › MCP: an MCP client on this machine uses this page through the local bridge (tools/lab-mcp.mjs). This module is the page's wiring of it:
//   - what each tool needs from the page (mcp-tools.mjs), built from the page's own objects and paths: nothing here keeps a second copy of the app's state;
//   - the link to the bridge (mcp-link.mjs) and the section's texts (the command that starts the bridge, the agent's setup), status line and summary badge.
// Looking for the bridge by itself, as the Android lab does: at once where the browser does not ask before a page reaches this computer (a page served from this
// computer, or a browser without that permission); where it would ask (a public page, Local Network Access), only once the user opens "Connect an agent" or presses
// Connect, so a visitor who never uses MCP is never asked. A hidden tab looks again when it is shown. `autoWatch: false` (the page as an extra virtual device inside
// another lab page): the link never looks or connects by itself, only the user's Connect does.
import { createMcpTools, CONFIG_PARTS } from './mcp-tools.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { createMcpLink, readMcpSettings, mcpServeCommand, mcpAgentSetup, MCP_AGENTS, MCP_DEFAULT_ORIGINS, MCP_DEFAULT_PORT, mcpBridgePort, localNetworkAccess } from './mcp-link.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { runSimctl } from '../simctl.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { DEVICES, DEFAULT_SETTINGS, DYNAMIC_TYPE, sanitizeSettings, geometryFor, SYSTEM_VERSION } from '../devices.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { sanitizeHostMap } from '../lib/host-map.js?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';
import { installKey } from '../installed-apps.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';

let _layoutPanelMod = null;
const loadLayoutPanelMod = () => (_layoutPanelMod ??= import('../layout-panel.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3'));

export const MCP_KEY = 'iosweb-mcp-v1';
/** Device settings the app reads when it starts (app.mjs LAUNCH_SETTINGS, by setting name): changed while it runs, they apply at the next launch. */
const AT_LAUNCH = new Set(['clock', 'swiftuiConfig', 'launchArgs', 'translationCache', 'systemTranslationCache', 'arm64Translate', 'translateOnWorkers', 'cgRasterWasm', 'parallelThreads', 'tolerate', 'keepContainer', 'memoryMiB', 'locale', 'region', 'timeZone', 'engine']);
/** Tools that act on the app or the device: each call is one line of the execution log (the tools that change the Controls write their own line where they change them). */
const TRACED = new Set(['click_plugin_button', 'tap', 'type', 'swipe', 'scroll', 'scroll_to', 'steps', 'set_har_replay', 'record_screen', 'invoke_method', 'code_edit_file', 'code_revert_file', 'code_edit_method', 'apps', 'install_app', 'relaunch', 'reload', 'simctl']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (message, code = 'bad-args') => Object.assign(new Error(message), { code });

/**
 * What mcp-tools.mjs asks of the page. `lab`: { state, view, trace, consolePanel, network, netRules, pluginHost, pluginsPanel, installedApps, goHome, relaunch,
 * applySettings, renderPermissions, pushEnvironment, simctlDevice(choose) (the device the Terminal's simctl drives), diagnosticsText() }.
 */
export function createPageAdapter({ $, lab, doc = globalThis.document }) {
  const state = lab.state, note = (line) => lab.trace.append(line);
  const ended = () => (state.failure ? `failed (${state.failure.phase ?? 'run'}): ${state.failure.sentence ?? state.failure.message ?? 'see the execution log'}` : state.exited && state.lastExit ? `the app ended: ${state.lastExit.reason ?? 'exit'}${state.lastExit.code !== undefined && state.lastExit.code !== null ? ` (status ${state.lastExit.code})` : ''}` : null);
  const frameNow = () => (state.lastFrame && !state.lastFrame.launchScreen ? state.lastFrame : null);
  const run = () => ({
    running: !!state.running,
    busy: !!state.busy || !!state.opening,
    frame: state.running ? frameNow() : null,
    frames: state.realFrames ?? 0,
    ended: state.running ? null : ended(),
    ...(state.engine && typeof state.engine.nextInputSeq === 'number' ? {
      sentInputSeq: state.engine.nextInputSeq,
      settledInputSeq: state.guestIdle?.inputSeq ?? 0,
      framedInputSeq: state.guestIdle?.framedInputSeq ?? 0,
      guestIdle: !!state.guestIdle?.idle,
      animating: !!state.guestIdle?.animating,
      lifecycle: state.guestIdle?.lifecycle ?? null,
    } : {}),
  });
  const appState = () => ({ app: state.info ? installKey(state.info) : null, running: !!state.running, ...(state.running ? { frames: state.realFrames ?? 0 } : ended() ? { ended: ended() } : {}) });
  const engineNow = () => { if (!state.running || !state.engine) throw fail('No app is running.', 'no-app'); return state.engine; };
  const device = (choose = null) => lab.simctlDevice(choose);

  function status() {
    const info = state.info, g = geometryFor(state.settings), s = state.settings;
    return {
      app: info ? { name: info.displayName ?? info.name ?? null, bundleId: info.bundleId ?? null, executable: info.executableName ?? null, canRun: !!info.canRun, refused: (info.refusals ?? []).map((r) => `${r.code}: ${r.title ?? r.message}`) } : null,
      running: !!state.running, opening: !!state.busy || !!state.opening, frames: state.realFrames ?? 0, ended: state.running ? null : ended(),
      engine: s.engine, mode: s.tolerate === 'report' ? 'tolerant' : 'strict', renderer: lab.view.renderer?.path ?? s.renderer, headlessRender: lab.headlessActive ? lab.headlessActive() : s.headlessRender === true,
      device: { name: g.name, width: g.width, height: g.height, scale: g.scale, unit: 'points', orientation: s.orientation, appearance: s.dark ? 'dark' : 'light', locale: `${s.locale}_${s.region}`, timeZone: s.timeZone, system: `iOS ${SYSTEM_VERSION}`, connectivity: s.network.connectivity },
      build: state.pageBuild ?? state.build?.revision ?? null,
    };
  }

  // ---- input: the engine's own events, with the page's clock, as device-view.mjs sends a mouse or a finger ----
  const input = {
    async tap(x, y, { holdMs = 60 } = {}) {
      const engine = engineNow(), t0 = performance.now();
      const fastHeadless = !!(lab.headlessActive?.() && holdMs <= 80);
      engine.pointer('down', x, y, t0);
      if (!fastHeadless) await sleep(holdMs);
      if (state.engine === engine && state.running) engine.pointer('up', x, y, fastHeadless ? t0 + holdMs : performance.now());
    },
    async swipe(from, to, ms) {
      const engine = engineNow(), started = performance.now(), alive = () => state.engine === engine && state.running;
      engine.pointer('down', from.x, from.y, started);
      for (;;) {
        await sleep(16); if (!alive()) return;
        const t = Math.min(1, (performance.now() - started) / ms);
        engine.pointer('move', from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, performance.now());
        if (t >= 1) break;
      }
      engine.pointer('up', to.x, to.y, performance.now());
    },
    async wheel(x, y, dx, dy) { engineNow().wheel(x, y, dx, dy, performance.now()); },
    /** Text into the field that has the keyboard focus: the page's own text input (#ios-text-input, app.mjs handleTextInput), which the page shows when the app focuses a field. */
    async type({ value, submit = false, focusWaitMs = 0 }) {
      engineNow();
      let field = doc.getElementById('ios-text-input');
      for (const until = Date.now() + focusWaitMs; !field && Date.now() < until;) { await sleep(50); field = doc.getElementById('ios-text-input'); }
      if (!field) throw fail('No text field of the app has the keyboard focus: tap a text field first (give text, element_key or x and y, and type taps it before typing).', 'no-focus');
      field.focus(); field.value = value; field.setSelectionRange?.(value.length, value.length);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      const multiline = field.tagName === 'TEXTAREA';
      if (submit && !multiline) field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      return { typed: value.length, field: field.dataset.field ?? null, multiline, submitted: submit && !multiline, ...(submit && multiline ? { note: 'A multi-line field has no submit: Return is a line break there.' } : {}) };
    },
  };

  // ---- the apps of the device, through the device the Terminal's simctl drives (app.mjs simctlContext) ----
  const apps = {
    async list() {
      const current = state.info ? installKey(state.info) : null;
      return { apps: (await lab.installedApps.list()).map(({ icon, iconDark, ...app }) => ({ ...app, current: app.bundleId === current, running: app.bundleId === current && !!state.running })), ...appState() };
    },
    async open(id) { const message = await device().launch(id); return { opened: !!state.running || !!state.exited, message, ...appState() }; },
    async close() { if (!state.running && !state.busy && !state.opening) throw fail('No app is running.', 'no-app'); await lab.goHome(); return { closed: !state.running, ...appState() }; },
    async remove(id) { return { message: await device().uninstall(id) }; },
    async install(file, { open = true } = {}) {
      if (!/\.(ipa|zip)$/i.test(file.name)) throw fail(`${file.name}: give an .ipa, or a .zip of the .app (a .app folder cannot be sent by the bridge).`);
      if (open !== false && typeof lab.openApp === 'function') {
        let info; try { info = await lab.openApp(file, { autoRun: true }); }
        catch (error) { const refused = (state.info?.refusals ?? []).map((r) => `${r.code}: ${r.message}`); throw fail(`${error?.message ?? error}${refused.length ? ` Refused: ${refused.join('; ')}` : ''}`, 'install-failed'); }
        if (!info?.canRun || info.notAnApp) {
          const refused = (info?.refusals ?? state.info?.refusals ?? []).map((r) => `${r.code}: ${r.message}`);
          throw fail(`${info?.displayName ?? file.name} cannot be run.${refused.length ? ` Refused: ${refused.join('; ')}` : ''}`, 'install-failed');
        }
        const id = state.installed?.bundleId ?? info.bundleId ?? (state.info ? installKey(state.info) : null);
        return { installed: true, bundleId: id, sizeBytes: file.size, message: `Installed and started ${info.displayName ?? file.name}`, ...appState(), note: 'wait_frame waits for its first frame (or pass wait_frame: true / screenshot: true).' };
      }
      let message; try { message = await device(async () => file).install(file.name); }
      catch (error) { const refused = (state.info?.refusals ?? []).map((r) => `${r.code}: ${r.message}`); throw fail(`${error?.message ?? error}${refused.length ? ` Refused: ${refused.join('; ')}` : ''}`, 'install-failed'); }
      const id = state.installed?.bundleId ?? (state.info ? installKey(state.info) : null);
      if (!open || !id) return { installed: true, bundleId: id, sizeBytes: file.size, message, note: 'Installed on the home screen: apps with action "open" starts it.' };
      const launched = await device().launch(id);
      return { installed: true, bundleId: id, sizeBytes: file.size, message: `${message}. ${launched}`, ...appState(), note: 'wait_frame waits for its first frame.' };
    },
  };

  // ---- the Controls ----
  const mocksPanel = () => lab.netRules.panels.mocks, blocksPanel = () => lab.netRules.panels.blocks;
  const ruleErrors = (result) => { if (result?.errors?.length) throw fail(result.errors.map((error) => error.message).join(' ')); return result; };
  const mocks = {
    upsert(spec) { const result = ruleErrors(mocksPanel().upsert(spec)); note(`MCP (set_mock): endpoint mock ${result.id} ${spec.method ?? 'ANY'} ${String(spec.url ?? '').slice(0, 200)}`); return { id: result.id }; },
    remove(id) { const removed = mocksPanel().remove(id); if (removed) note(`MCP (remove_mock): ${id}`); return { removed }; },
    list() { return { app: lab.netRules.appKey, mocks: mocksPanel().list(), ...(lab.netRules.appKey ? {} : { note: 'No app is open: mocks are kept per app.' }) }; },
  };
  const blocks = {
    add(spec) { const result = ruleErrors(blocksPanel().add(spec)); note(`MCP (set_block): ${spec.scope ?? 'endpoint'} rule ${String(spec.host ?? spec.url ?? '').slice(0, 200)}`); return { id: result.id }; },
    remove(id) { const removed = blocksPanel().remove(id); if (removed) note(`MCP (remove_block): ${id}`); return { removed }; },
    list() { return { app: lab.netRules.appKey, rules: blocksPanel().list(), ...(lab.netRules.appKey ? {} : { note: 'No app is open: blocked calls are kept per app.' }) }; },
  };
  const settingsChanged = () => { lab.applySettings(); lab.netRules.refreshHostMap(); lab.pushEnvironment(); };
  function hostRedirects(rules) {
    if (rules) {
      state.settings.network.hostMap = sanitizeHostMap(rules); state.settings = sanitizeSettings(state.settings); settingsChanged();
      note(`MCP (host_redirects): ${state.settings.network.hostMap.length} rule${state.settings.network.hostMap.length === 1 ? '' : 's'}`);
    }
    return { rules: state.settings.network.hostMap };
  }
  /** The device settings: the page's one settings object (devices.mjs DEFAULT_SETTINGS). `set`: a part of it, merged in; a key or value the page does not take refuses the whole change. */
  function deviceSettings(set) {
    const describe = () => ({ settings: structuredClone(state.settings), screen: geometryFor(state.settings), system: `iOS ${SYSTEM_VERSION}`,
      options: { device: [...DEVICES.map((d) => d.id), 'custom'], orientation: ['portrait', 'landscape'], dynamicType: DYNAMIC_TYPE.map((d, index) => `${index}: ${d.label}`), renderer: ['cpu', 'gpu'], headlessRender: [false, true], clock: ['hybrid', 'host', 'paced'], 'network.connectivity': [...doc.querySelectorAll('#dev-network option')].map((o) => o.value) } });
    if (!set) return describe();
    const wanted = [], next = structuredClone(state.settings);
    const merge = (target, source, shape, path) => {
      for (const [key, value] of Object.entries(source)) {
        const at = path ? `${path}.${key}` : key;
        if (!(key in shape)) throw fail(`Unknown setting: ${at} (available${path ? ` in ${path}` : ''}: ${Object.keys(shape).join(', ')}).`);
        if (at === 'network.hostMap') throw fail('network.hostMap is the Redirect hosts list: use host_redirects.');
        if (shape[key] && typeof shape[key] === 'object' && !Array.isArray(shape[key])) { if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail(`${at} is a group of settings: give an object with ${Object.keys(shape[key]).join(', ')}.`); merge(target[key], value, shape[key], at); }
        else { target[key] = value; wanted.push([at, value]); }
      }
    };
    merge(next, set, DEFAULT_SETTINGS, '');
    const clean = sanitizeSettings(next), read = (object, at) => at.split('.').reduce((value, key) => value?.[key], object);
    const refused = wanted.filter(([at, value]) => JSON.stringify(read(clean, at)) !== JSON.stringify(value)).map(([at, value]) => `${at} = ${JSON.stringify(value)} (the page keeps ${JSON.stringify(read(clean, at))})`);
    if (refused.length) throw fail(`Not accepted, nothing was changed: ${refused.join('; ')}.`);
    const changed = wanted.filter(([at, value]) => JSON.stringify(read(state.settings, at)) !== JSON.stringify(value)).map(([at]) => at);
    state.settings = clean; settingsChanged();
    const atLaunch = state.running ? changed.filter((at) => AT_LAUNCH.has(at)) : [];
    if (atLaunch.length) { const box = $('relaunch-note'), label = $('relaunch-text'); if (box && label) { box.hidden = false; label.textContent = 'Settings changed that apply at launch.'; } }
    if (changed.length) note(`MCP (device): changed ${changed.join(', ')}`);
    return { changed, ...(atLaunch.length ? { applyAtLaunch: atLaunch, note: 'These are read when the app starts: relaunch applies them.' } : {}), ...describe() };
  }
  const config = {
    /** The same document as the Controls' Export (app.mjs #cfg-export), or only some of its parts. */
    export(parts) {
      const has = (part) => !parts || parts.includes(part), pkg = lab.netRules.exportPackage(), plugins = lab.pluginsPanel?.list?.() ?? [];
      const packagePart = pkg && (has('mocks') || has('blockedCalls')) ? { name: pkg.name, ...(has('mocks') ? { mocks: pkg.mocks } : {}), ...(has('blockedCalls') ? { blockedCalls: pkg.blockedCalls } : {}) } : null;
      const document = { format: 'ios-lab-config', version: 1, exportedAt: new Date().toISOString(), ...(has('settings') ? { settings: state.settings } : {}), ...(has('permissions') ? { permissions: state.perms } : {}), ...(packagePart ? { package: packagePart } : {}), ...(has('plugins') && plugins.length ? { plugins } : {}) };
      return { document, holds: { settings: has('settings'), permissions: has('permissions'), app: packagePart?.name ?? null, mocks: packagePart?.mocks?.length ?? 0, blockedCalls: packagePart?.blockedCalls?.length ?? 0, extensions: document.plugins?.length ?? 0 }, parts: CONFIG_PARTS };
    },
    /** Through the Controls' own Import (the file input of #cfg-import): the document is given to it as a file, and what it says in its status line is the answer. */
    async import(document, { allowPlugins = false } = {}) {
      if (document.format !== 'ios-lab-config' || document.version !== 1) throw fail('Nothing changed: not a document of export_config or a file saved with Export (format ios-lab-config, version 1).');
      if (!document.settings || typeof document.settings !== 'object') throw fail('Nothing changed: the document has no settings part (the page\'s Import replaces the device settings, so a document of only some parts is not imported: export without "parts", or use device, set_mock and set_block).');
      if (Array.isArray(document.plugins) && document.plugins.length && !allowPlugins) throw fail(`Nothing changed: the document carries ${document.plugins.length} extension${document.plugins.length === 1 ? '' : 's'} (${document.plugins.map((p) => String(p?.name ?? '?')).join(', ').slice(0, 300)}), JavaScript this page would run. Review the code, then pass allowPlugins: true.`, 'plugins-not-allowed');
      const field = $('cfg-import-file'), line = $('cfg-status');
      if (!field || !line || typeof DataTransfer !== 'function') throw fail('The configuration import is not available on this page.', 'unsupported');
      const said = new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => { observer.disconnect(); clearTimeout(timer); resolve(line.textContent); });
        const timer = setTimeout(() => { observer.disconnect(); reject(fail('The page did not answer the import in 10 s.', 'timeout')); }, 10000);
        observer.observe(line, { childList: true, characterData: true, subtree: true });
      });
      const transfer = new DataTransfer(); transfer.items.add(new File([JSON.stringify(document)], 'ios-lab-config.json', { type: 'application/json' }));
      field.files = transfer.files; field.dispatchEvent(new Event('change', { bubbles: true }));
      const answer = String(await said);
      if (/^Nothing changed/.test(answer)) throw fail(answer);
      const parts = ['settings', ...(document.permissions ? ['permissions'] : []), ...(document.package?.mocks ? ['mocks'] : []), ...(document.package?.blockedCalls ? ['blockedCalls'] : []), ...(document.plugins?.length ? ['plugins'] : [])];
      note(`MCP (import_config): ${parts.join(', ')}${document.plugins?.length ? ` (${document.plugins.length} extension${document.plugins.length === 1 ? '' : 's'}, allowed by the caller)` : ''}`);
      return { imported: parts, page: answer, ...(document.exportedAt ? { exportedAt: document.exportedAt } : {}) };
    },
  };

    let cachedWindows = null, cachedRunSeq = -1;
    return {
      status, run, onFrame: lab.onFrameSignal ?? null,
      onDebugEvent: lab.debuggerCtrl ? (fn) => lab.debuggerCtrl.onEvent(fn) : null,
      query: (method, args) => lab.pluginHost.query(method, method === 'screenshot' ? { preferDataUrl: true, ...args } : args),
      async viewTree() {
        const engine = engineNow();
        if (typeof engine.pluginQuery !== 'function') throw fail('The engine in use has no view hierarchy reader: the tree is read by the binary engine.', 'unsupported');
        if (state.guestIdle?.lifecycle === 'SwiftUI (App.main)') {
          return { windows: [], scan: { scanned: 0, done: true, pages: 0, ms: 0, reused: true }, truncated: false };
        }
        if (cachedRunSeq !== state.runSeq) { cachedRunSeq = state.runSeq; cachedWindows = null; }
        const { fetchViewTree } = await loadLayoutPanelMod();
        const tree = await fetchViewTree((query, args) => engine.pluginQuery(query, args), { known: cachedWindows });
        cachedWindows = (tree.windows ?? []).map((w) => w.handle).filter(Boolean);
        return tree;
      },
    rendered: async (maxNodes) => {
      const f = frameNow();
      if (!f) return [];
      const { renderedHierarchyOf } = await loadLayoutPanelMod();
      return renderedHierarchyOf(f, null, maxNodes);
    },
    plugins: () => lab.pluginHost.list?.() ?? [],
    pluginStore: { list: () => lab.pluginsPanel?.list?.() ?? [], save: (spec) => { const saved = lab.pluginsPanel.save(spec); note(`MCP (save_plugin): extension "${saved.plugin.name}" ${saved.created ? 'created' : 'changed'}${saved.plugin.enabled ? '' : ' (off)'}`); return saved; } },
    clickButton: (id, button) => lab.pluginHost.clickButton(id, button, { by: 'mcp' }),
    console: () => lab.consolePanel.entries, network: () => lab.network.entries, trace: () => lab.trace.lines, diagnostics: () => lab.diagnosticsText(),
    mocks, blocks, hostRedirects, harReplay: lab.harReplay ? { set: (args) => lab.harReplay.set(args), status: () => lab.harReplay.status() } : null, recordScreen: lab.recordScreen ?? null, config, device: deviceSettings, input, apps,
    async relaunch() {
      if (state.settings.engine !== 'source-dev' && !state.info?.canRun) throw fail(state.info ? 'The open app cannot be run (lab_status says why).' : 'No app is open to launch again: open one first (apps with action "open", or install_app).', 'no-app');
      await lab.relaunch(); return { relaunched: true, ...appState(), note: 'wait_frame waits for its first frame.' };
    },
    simctl: (line, { choose = null } = {}) => runSimctl(line, device(choose)),
  };
}

/**
 * The MCP section of the Controls. `lab`: see createPageAdapter. `autoWatch`: whether the page may look for the bridge by itself (false for a page that is an extra
 * virtual device inside another lab page: only the top page talks to the bridge unless the user presses Connect here). `storage`, `location`: injectable for tests.
 * Returns { tools, link, texts(), begin() }.
 */
export function createMcpPanel({ $, lab, autoWatch = true, storage = globalThis.localStorage, location = globalThis.location, doc = globalThis.document }) {
  const tools = createMcpTools(createPageAdapter({ $, lab, doc }));
  const summaryText = { conectado: 'connected', conectando: 'connecting', procurando: 'waiting for bridge', ocupado: 'in another tab', erro: 'error' };
  let wasConnected = false;
  const link = createMcpLink({
    execute: (tool, args, context) => { if (TRACED.has(tool) && !(tool === 'apps' && (args?.action ?? 'list') === 'list')) lab.trace.append(`MCP (${tool})${describeCall(tool, args)}`); return tools.execute(tool, args, context); },
    onState: ({ state: linkState, message, calls, lastTool }) => {
      const connected = linkState === 'conectado';
      $('mcp-summary').textContent = summaryText[linkState] ?? 'off';
      $('mcp-status').textContent = connected ? `Connected to ${message}. ${calls ? `${calls} ${calls === 1 ? 'call' : 'calls'} (last: ${lastTool}).` : 'Ask the MCP client for something.'}` : message || 'Disconnected.';
      $('mcp-status').dataset.state = connected ? 'ok' : linkState === 'erro' ? 'error' : '';
      $('mcp-connect').textContent = connected || linkState === 'conectando' ? 'Disconnect' : 'Connect';
      if (connected !== wasConnected) { wasConnected = connected; lab.trace.append(connected ? `MCP: connected to the bridge at ${message}; an MCP client on this machine can now use this page` : `MCP: the bridge link ended (${message || 'disconnected'})`); }
    },
  });

  let agent = 'claude', script = { url: 'tools/lab-mcp.mjs', published: true, checked: false };   // published: the bridge is served beside the page (the site's layout); a development copy of the page has it in the repository only
  try { script.url = new URL('tools/lab-mcp.mjs', location.href).href; } catch { /* keeps the relative form */ }
  const save = () => { try { storage?.setItem(MCP_KEY, JSON.stringify({ url: $('mcp-url').value, lan: $('mcp-lan').checked, agent })); } catch { /* the fields last for this page */ } };
  const texts = () => {
    const port = mcpBridgePort($('mcp-url').value), lan = $('mcp-lan').checked, origin = location.origin;
    const setup = mcpAgentSetup(agent, { port, host: lan ? '<local IP the bridge shows>' : '127.0.0.1' });
    const serve = script.published ? mcpServeCommand({ port, origin, lan, scriptUrl: script.url })
      : ['node ios-binary/lab-ui/tools/lab-mcp.mjs serve', ...(port !== MCP_DEFAULT_PORT ? ['--port', String(port)] : []), ...(/^https?:\/\//.test(origin) && !MCP_DEFAULT_ORIGINS.includes(origin) ? ['--origin', origin] : []), ...(lan ? ['--host', '0.0.0.0'] : [])].join(' ');
    return { serve, agent: setup.text, where: setup.where, link: lan ? null : setup.link };   // the one-click link needs a real address, so not in the network mode
  };
  const render = () => {
    const now = texts(); $('mcp-config-json').textContent = now.serve; $('mcp-agent-command').textContent = now.agent; $('mcp-agent-where').textContent = now.where;
    for (const button of [...($('mcp-agent-pick').querySelectorAll?.('button') ?? [])]) button.setAttribute('aria-pressed', String(button.dataset.agent === agent));
    const one = $('mcp-agent-link'); one.hidden = !now.link; if (now.link) one.href = now.link; else one.removeAttribute?.('href');
  };
  /** Whether the bridge is served beside this page (the published site and its local copies are; the page served straight from the repository is not): asked once, of this page's own origin. */
  async function checkScript() {
    if (script.checked) return; script.checked = true;
    try { const response = await fetch(script.url, { method: 'HEAD', cache: 'no-store' }); script.published = !!response.ok; } catch { script.published = false; }
    if (!script.published) { const download = $('mcp-script-link'); if (download) { download.removeAttribute('href'); download.removeAttribute('download'); download.title = 'In this development copy of the page the bridge is ios-binary/lab-ui/tools/lab-mcp.mjs of the repository'; } }
    render();
  }

  $('mcp-agent-pick').addEventListener('click', (event) => { const picked = event.target.closest?.('button')?.dataset.agent; if (!MCP_AGENTS.includes(picked)) return; agent = picked; save(); render(); });
  try { const saved = readMcpSettings(JSON.parse(storage?.getItem(MCP_KEY) ?? 'null')); $('mcp-url').value = saved.url; $('mcp-lan').checked = saved.lan; if (MCP_AGENTS.includes(saved.agent)) agent = saved.agent; } catch { /* storage unavailable */ }
  render();
  $('mcp-url').addEventListener('input', () => { save(); render(); });
  $('mcp-url').addEventListener('change', () => { if (link.state.watching) link.watch({ url: $('mcp-url').value }); });   // another port: look there
  $('mcp-lan').addEventListener('change', () => { save(); render(); });
  for (const [buttonId, pick] of [['mcp-copy', 'serve'], ['mcp-copy-agent', 'agent']]) $(buttonId).addEventListener('click', async () => {
    const button = $(buttonId), value = texts()[pick];
    try { await navigator.clipboard.writeText(value); button.textContent = 'Copied'; } catch { button.textContent = 'Copy failed'; }
    setTimeout(() => { button.textContent = 'Copy'; }, 1500);
  });
  let watchStarted = false;
  $('mcp-connect').addEventListener('click', () => {
    if (link.connected || link.state.state === 'conectando') { link.disconnect(); return; }
    save(); watchStarted = true; link.connect({ url: $('mcp-url').value });
  });
  const begin = () => { if (watchStarted) { link.nudge(); return; } watchStarted = true; link.watch({ url: $('mcp-url').value }); };
  if (autoWatch) {
    localNetworkAccess({ location }).then((access) => {
      if (access === 'granted' || access === 'unsupported') { begin(); return; }
      if (watchStarted) return;
      $('mcp-status').textContent = access === 'denied' ? 'This browser blocks the page from reaching this computer (site settings › Local network access): the bridge cannot be reached.' : 'Opening "Connect an agent" looks for the bridge (the browser asks once to let this page reach your computer).';
      $('mcp-status').dataset.state = access === 'denied' ? 'error' : '';
    }, () => begin());
    doc.addEventListener?.('visibilitychange', () => { if (doc.visibilityState === 'visible' && watchStarted) link.nudge(); });
  } else {
    $('mcp-status').textContent = 'This page is an extra virtual device inside another lab page: it does not look for the bridge by itself (the main page talks to it). Connect connects this device instead.';
  }
  $('cp-mcp-setup')?.addEventListener('toggle', () => { if (!$('cp-mcp-setup').open) return; checkScript(); if (autoWatch) begin(); });   // Controls › Extensions › MCP › Connect an agent
  return { tools, link, texts, begin, get agent() { return agent; } };
}

/** A few words of a call for the execution log (never a body or a typed text). */
function describeCall(tool, args = {}) {
  const target = args.text ? ` "${String(args.text).slice(0, 60)}"` : args.element_key ? ` ${String(args.element_key).slice(0, 60)}` : Number.isFinite(args.x) && Number.isFinite(args.y) ? ` at ${Math.round(args.x)}, ${Math.round(args.y)}` : '';
  if (tool === 'tap' || tool === 'scroll' || tool === 'swipe') return `:${target || ' the screen'}`;
  if (tool === 'type') return `: ${String(args.value ?? '').length} characters${target ? ` into${target}` : ''}`;
  if (tool === 'apps') return `: ${String(args.action ?? 'list')}${args.id ? ` ${String(args.id).slice(0, 120)}` : ''}`;
  if (tool === 'install_app') return `: ${String(args.bridge?.file?.name ?? args.path ?? '').slice(0, 120)}`;
  if (tool === 'simctl') return `: ${String(args.command ?? '').slice(0, 200)}`;
  if (tool === 'click_plugin_button') return `: ${String(args.plugin ?? '').slice(0, 60)} › ${String(args.button ?? '').slice(0, 60)}`;
  return '';
}
