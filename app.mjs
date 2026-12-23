// The iOS Browser Lab page: wires the controls, the device view, the dock panels, input of an .ipa / .app / folder, and the engines (engine-api.mjs).
// Structure and behaviour follow the Android lab's src/app.js; everything runs in this browser and the page makes no request beyond its own origin.
import { initCollapsibleSections } from './lib/panel-sections.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { initHelpTips } from './lib/help-tips.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { initControlPanelUI } from './lib/control-panel-ui.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { DEFAULT_RELAY_ORIGIN, loopbackOrigin, probeLocalRelayInfo, localNetworkAccess, watchLocalNetworkAccess, relayScriptUrl, relayPortFromProxy, relayStartCommand } from './local-relay.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { clientIdentityStatus, parseClientCertHosts } from './client-identity.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createRelaySimctl } from './relay-simctl.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createToolDock } from './lib/tool-dock.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { createDeviceZoom } from './lib/device-zoom.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { createDeviceFullscreen } from './lib/device-fullscreen.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { createModalHost } from './lib/lab-modal.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { DEVICES, deviceById, DYNAMIC_TYPE, LANGUAGES, REGIONS, TIME_ZONES, DEFAULT_SETTINGS, deviceConfigFor as deviceConfigOf, sanitizeSettings, geometryFor, SYSTEM_VERSION } from './devices.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createDeviceView } from './device-view.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createEngines, EngineUnavailable, PROTOCOL, stallSentence, stallLines } from './engine-api.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { filesFromEntry, BundleError } from './ios/bundle.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { runSimctl, runSimctlArgs } from './simctl.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createTerminal } from './terminal.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createAnalysisClient } from './analysis-client.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { setImageAssets } from './engines/source-dev/host/image-painter.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { describeSymbol } from './engines/source-dev/host/sf-symbols.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { setBitmapPixels } from './engines/source-dev/host/canvas-painter.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { decodeFrameInPlace } from './engines/source-dev/host/frame-codec.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { registerFontAlias, unregisterFontAlias, clearFontAliases, perEmMetrics } from './engines/source-dev/host/text-metrics.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { FORMAT, deleteContainer, loadSystem, saveSystem } from './engines/binary/container-store.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createTrace, createConsole, createNetwork, createDiagnostics, createExamples, renderSummary, download } from './panels.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { diagnosticsSummary, diagnosticsSections, isDataStop, shortUrls, withoutIdentity, bundleImageNames, importAnalysisLines } from './diagnostics-summary.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import * as installedApps from './installed-apps.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createHomeScreen } from './home-screen.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createNetRulesPanel } from './net-rules-panel.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createHarReplayPanel } from './lib/har-replay-panel.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { createWebViews } from './web-views.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createShareRequests } from './share-requests.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createServicesUI } from './services-ui.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createWebAuthSheet } from './web-auth-sheet.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { swiftRuntimeOf, swiftRuntimeOfImage, swiftRuntimeLine } from './swift-runtime.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createLayoutBoundsOverlay } from './layout-bounds.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createPluginHost, layoutBoundsFromFrame, matchFrameTargets } from './plugins/plugin-host.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createPluginsPanel } from './plugins/plugins-panel.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createExtensionStore } from './plugins/extension-store.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { NetRouteController } from './plugins/plugin-net-routes.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { SideTabManager } from './plugins/lab-side-tabs.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { OverlayManager } from './plugins/lab-overlays.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { readScrollInfo, scrollToTarget } from './plugins/lab-scroll.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { DebuggerController } from './plugins/debugger-controller.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { renderVariant as renderDeviceVariant } from './plugins/render-variant.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { makeDraggable, installDropTarget } from './plugins/lab-drag.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { createMcpPanel } from './mcp/mcp-panel.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { connectFleet } from './fleet.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { SETTINGS_KEYS, KEPT, RESET_NOTE_KEY, resetStoredSettings, resetTraceLine } from './lab-settings-reset.mjs?b=62b807821defaf0b886e7c499cf960196387a647';

const $ = (id) => document.getElementById(id);
const SETTINGS_KEY = 'iosweb-lab', PERMS_KEY = 'iosweb-permissions';
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable: the choice lasts for this page */ } },
};

// Several devices (fleet.mjs, the Devices tab): this document is the page's first device or, in an iframe the page opened (?fleet-instance), an extra one with its own
// saved profile. The first device reads and writes what the page always did. An extra device's app container and stored permission choices are not kept (the container
// store is keyed by bundle id alone, so keeping them would mix them with the first device's): the engine is told keepContainer false, whatever the profile says.
const fleet = connectFleet(window);
const saveSettings = (settings) => { if (fleet.instance) fleet.saveSettings(settings); else store.set(SETTINGS_KEY, settings); fleet.report({ settings }); };
const deviceConfigFor = (settings) => (fleet.instance ? { ...deviceConfigOf(settings), keepContainer: false } : deviceConfigOf(settings));
const state = { settings: sanitizeSettings(fleet.instance ? fleet.loadSettings() : store.get(SETTINGS_KEY)), bundle: null, info: null, engine: null, running: false, busy: false, reports: [], files: [], perms: {}, devModuleBytes: null, devModuleName: null, example: null, iconLogs: [], adsState: null, clientIdentities: null };
const engines = createEngines();
// keepworker (on by default): the binary engine's Worker is kept between Runs of the same app and lab build instead of being terminated at each Stop (engine-api.mjs stop({ keep }) and
// beginRun; the Worker releases the ended run: worker.mjs reset). Off with Controls › Execution › Advanced › Keep the engine Worker between Runs (kept in this browser), or
// ?engine-query=keepworker=0; ?engine-query=keepworker=1 turns it on whatever the setting says.
const KEEPWORKER_KEY = 'iosweb-keepworker';
state.keepWorker = store.get(KEEPWORKER_KEY) !== false;
const keepWorkerParam = new URLSearchParams(new URLSearchParams(location.search).get('engine-query') ?? '').get('keepworker'), keepWorkerQuery = keepWorkerParam === '1';
// Translate on compiler Workers and the native CoreGraphics rasterizer: settings sent to the Worker (deviceConfigFor); ?engine-query=tcompile=… and cgwasm=… win there,
// so the switches show what the URL makes the run do
const engineQueryParams = new URLSearchParams(new URLSearchParams(location.search).get('engine-query') ?? ''), tcompileParam = engineQueryParams.get('tcompile'), cgwasmParam = engineQueryParams.get('cgwasm');
const pageParams = new URLSearchParams(location.search);
const URL_HEADLESS = ['1', 'true', 'on'].includes(pageParams.get('headless')) ? true : ['0', 'false', 'off'].includes(pageParams.get('headless')) ? false : null;
function headlessForLoad(settings = state.settings) { return URL_HEADLESS !== null ? URL_HEADLESS : settings?.headlessRender === true; }
let lastHeadlessApplied = headlessForLoad();
const keepWorkerOn = () => state.settings.engine === 'binary' && keepWorkerParam !== '0' && (state.keepWorker === true || keepWorkerQuery);
/** The app a kept Worker may run again: the same opened file (name, size, date) and bundle id; a folder or another input by its identity. */
const appKeys = new WeakMap(); let appKeySeq = 0;
function appKeyOf() {
  const input = state.openInput, id = state.info?.bundleId ?? '';
  if (input instanceof Blob) return `file:${input.name ?? ''}|${input.size}|${input.lastModified ?? 0}|${id}`;
  if (input && typeof input === 'object') { if (!appKeys.has(input)) appKeys.set(input, ++appKeySeq); return `input:${appKeys.get(input)}|${id}`; }
  return null;
}
const EXAMPLES_BASE = new URL(new URLSearchParams(location.search).get('examples') ?? './examples/', location.href);
const DEFAULT_MODULE = new URLSearchParams(location.search).get('module') ?? '../../../ios-swiftui/web/gallery.wasm';   // relative to this page; configurable here, in Controls › Execution, or with ?module=

// ------------------------------------------------------------------------------------------------------------------ theme
const theme = () => document.documentElement.dataset.theme;
$('theme-toggle').addEventListener('click', () => { const next = theme() === 'light' ? 'dark' : 'light'; document.documentElement.dataset.theme = next; try { localStorage.setItem('iosweb-theme', next); } catch { /* ignore */ } fleet.setTheme(next); });

// ---------------------------------------------------------------------------------------------------------------- panels
const modalHost = createModalHost();
let pluginHost = null, pluginsPanel = null, labHighlights = null;
const trace = createTrace({ $ });
const consolePanel = createConsole({ root: $('logcat'), getName: () => state.info?.bundleId ?? 'app' });
const openNetworkSection = () => { for (const id of ['control-panel', 'cp-sec-network']) { const section = $(id); if (section) section.open = true; } };
// the request window (a click on a request in the Network panel): its "Create mock…" opens the Endpoint mock dialog filled from the request, "Redirect <host>…" adds a Redirect hosts rule (as the Android page does)
const network = createNetwork({ root: $('netlog'), openModal: (options) => modalHost.open(options), getName: () => state.info?.bundleId ?? 'app',
  createMock: (entry) => {
    const skip = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'date', 'set-cookie', 'vary', 'age', 'server', 'alt-svc', 'strict-transport-security']);
    let url = entry.url; try { const parsed = new URL(entry.url); url = `${parsed.origin}${parsed.pathname}`; } catch { /* kept as is */ }
    const headers = (entry.responseHeaders ?? []).filter(([name]) => !skip.has(String(name).toLowerCase())).map(([name, value]) => ({ name, value }));
    openNetworkSection();
    netRules.panels.mocks.openPrefilled({ name: `${entry.method} ${entry.host}${entry.path?.split('?')[0] ?? ''}${entry.responseBodyTruncated ? ' (body cut at 48 KB)' : ''}`.slice(0, 120), method: entry.method, url, status: entry.status ?? 200, reason: entry.reason ?? '', headers: headers.length ? headers : [{ name: 'Content-Type', value: entry.contentType ?? 'application/json' }], body: entry.responseBody ?? '' });
  },
  blockCalls: { has: (scope, entry) => netRules.panels.blocks.has(scope, entry), toggle: (scope, entry) => { openNetworkSection(); return netRules.panels.blocks.toggle(scope, entry); } },
  redirectHost: (entry) => { openNetworkSection(); netRules.panels.hostMap.addRule(`${entry.scheme ? `${entry.scheme}://` : ''}${entry.host}${entry.port && ![80, 443].includes(Number(entry.port)) ? `:${entry.port}` : ''}`); } });
// Redirect hosts (a device setting), Endpoint mocks and Blocked calls (per app): the Android lab's panels; a change reaches the running app's next request
const netRules = createNetRulesPanel({ $, onChange: () => pushEnvironment(), trace: (line) => trace.append(line), entries: () => network.entries,
  getHostMap: () => state.settings.network.hostMap,
  setHostMap: (rules) => { state.settings.network.hostMap = rules; state.settings = sanitizeSettings(state.settings); saveSettings(state.settings); syncControls(); pushEnvironment(); } });
const harReplayPanel = createHarReplayPanel({
  $,
  getEngine: () => state.engine ?? engines.binary,
  getNetlogEntries: () => network.entries,
  getPackage: () => state.info?.bundleId ?? 'app',
  trace: (line) => trace.append(line),
  onChange: () => scheduleDiagSummary(),
});
const adsPanel = (() => {
  let real = null, loading = null, pendingState = null;
  const syncBadge = () => {
    const badge = $('ads-summary');
    if (!badge) return;
    const cfg = state.settings.ads;
    if (!cfg?.enabled) { badge.textContent = 'off'; return; }
    if (pendingState?.sdkDetected) { badge.textContent = `${pendingState.counters?.fills ?? 0}/${pendingState.counters?.loads ?? 0}`; return; }
    badge.textContent = cfg.preset && cfg.preset !== 'fill' ? cfg.preset : 'on';
  };
  const ensure = () => {
    if (real) return Promise.resolve(real);
    return (loading ??= import('./ads-panel.mjs?b=62b807821defaf0b886e7c499cf960196387a647').then(({ createAdsPanel }) => {
      real = createAdsPanel({
        $,
        getConfig: () => state.settings.ads,
        onChange: (ads) => {
          state.settings = sanitizeSettings({ ...state.settings, ads });
          applySettings({ pushToEngine: false });
          if (state.running && state.engine?.setAdsConfig) {
            state.engine.setAdsConfig(state.settings.ads).then((st) => {
              if (st) { state.adsState = st; real.updateState(st); scheduleDiagSummary(); }
            }, () => {});
          }
        },
        onTrigger: (action) => (state.running && state.engine?.triggerAdsAction ? state.engine.triggerAdsAction(action) : Promise.resolve({ ok: false, reason: 'No app is running.' })),
        trace: (line) => trace.append(line),
      });
      if (pendingState !== null) real.updateState(pendingState);
      return real;
    }));
  };
  const appSec = $('cp-sec-app');
  if (appSec?.open) ensure();
  appSec?.addEventListener('toggle', () => { if (appSec.open) ensure(); });
  $('cp-sub-ads')?.addEventListener('pointerdown', () => { ensure(); }, { once: true });
  syncBadge();
  return {
    render() { if (real) real.render(); else syncBadge(); },
    updateState(st) {
      pendingState = st ?? null;
      if (real) real.updateState(pendingState);
      else { syncBadge(); if (pendingState?.sdkDetected) ensure(); }
    },
    switchTab(tab) { if (real) real.switchTab(tab); else ensure().then((p) => p.switchTab(tab)); },
  };
})();
const ruleHitsSeen = new Set(), bitmapIds = new Set();
const freeBitmaps = () => {
  for (const id of bitmapIds) setBitmapPixels(id, null);
  bitmapIds.clear();
  if (typeof imageBitmaps !== 'undefined') {
    for (const c of imageBitmaps.values()) { if (c && 'width' in c) { c.width = 0; c.height = 0; } }
    imageBitmaps.clear();
  }
};
// the web fonts of the fonts the running app registered (by PostScript name): removed when the next run starts
const pageFonts = new Map();
const freeFonts = () => { for (const faces of pageFonts.values()) for (const face of faces) document.fonts.delete(face); pageFonts.clear(); clearFontAliases(); };
// Web views (WKWebView / SFSafariViewController): sandboxed iframes in the screen; the app's open-URL requests are shown to the user, never followed silently
const analysis = createAnalysisClient({ onProgress: (p) => showOpenProgress(p), note: (l) => trace.append(l) });
const webViews = createWebViews({ container: $('ios-content'), getSettings: () => environment().network, report: (m) => state.engine?.webReport?.(m), note: (l) => trace.append(l), log: (e) => { network.push({ run: state.runNumber ?? 0, ...e }); } });
const servicesUI = createServicesUI({ container: $('ios-content'), panel: $('services-list'), note: (l) => trace.append(l),
  answer: (m) => { state.engine?.permissionAnswer?.(m); queueMicrotask(renderDiagSummary); }, respond: (m) => state.engine?.notificationResponse?.(m),
  edit: async ({ service, value }) => {   // a stored choice edited in Controls: the Worker owns it while the app runs, the page writes it otherwise
    if (state.running && state.engine?.setPermission) { state.engine.setPermission({ service, value }); return; }
    const id = state.info?.bundleId; if (!id || fleet.instance) return; const sys = await loadSystem(id); if (value === null) delete sys.permissions[service]; else sys.permissions[service] = value; await saveSystem(id, sys); servicesUI.setStored(sys.permissions);
  } });
let svcReports = 0;
const webAuth = createWebAuthSheet({ container: $('ios-content'), answer: (m) => { state.engine?.webAuthAnswer?.(m); queueMicrotask(renderDiagSummary); }, note: (l) => { trace.append(l); queueMicrotask(renderDiagSummary); } });
const shares = createShareRequests({ answer: (m) => { state.engine?.shareAnswer?.(m); queueMicrotask(renderDiagSummary); }, note: (l) => { trace.append(l); queueMicrotask(renderDiagSummary); } });
function showOpenRequest(url) {
  const bar = document.createElement('div'); bar.className = 'open-url-request'; bar.setAttribute('role', 'alert'); bar.dataset.openUrlRequest = url;
  const text = document.createElement('span'); text.textContent = `The app asks to open ${url}. Nothing is opened unless you choose.`;
  const ok = /^https?:\/\//i.test(url), open = document.createElement('button'), dismiss = document.createElement('button'); open.textContent = ok ? 'Open in a new tab' : 'Cannot open (not an http or https address)'; open.disabled = !ok; dismiss.textContent = 'Dismiss';
  open.addEventListener('click', () => { window.open(url, '_blank', 'noopener,noreferrer'); trace.append(`open-URL request ${url}: opened in a new tab by you`); bar.remove(); });
  dismiss.addEventListener('click', () => { trace.append(`open-URL request ${url}: dismissed by you`); bar.remove(); });
  bar.append(text, open, dismiss); document.body.append(bar); trace.append(`open-URL request ${url}: shown to you (UIApplication openURL: or SFSafariViewController); the app was told it was not opened`);
}
const diagnostics = createDiagnostics({ $ });
// The diagnostics summary: always there (also where the Diagnostics tab is left out), shown as the Android lab shows its diagnostics: from the error screen over the preview
// (Show summary, Copy diagnostics) and from the Execution log tab (Summary); Controls › Execution keeps only a link. Copied or downloaded as text.
let diagTimer = null, diagMicroQueued = false, diagTextValue = '', diagTextDirty = true, diagDomDirty = true;
Object.defineProperty(state, 'diagText', {
  enumerable: true, configurable: true,
  get() { if (diagTextDirty) computeDiagText(); return diagTextValue; },
  set(v) { diagTextValue = v; diagTextDirty = false; },
});
function updateDiagBadges() {
  const dg = state.lastReport?.diagnostics, stubs = dg?.tolerantStubs?.length ?? 0;
  $('diag-summary-badge').textContent = !state.lastReport && !state.lastExit ? 'no run' : state.lastExit ? state.lastExit.reason : 'running';
  const tolerant = state.settings.tolerate === 'report', trapMode = state.settings.fatalTrapMode ?? 'stop';
  const badgeParts = [];
  if (tolerant) badgeParts.push(`tolerant${state.lastReport ? ` · ${stubs} stub${stubs === 1 ? '' : 's'} ran` : ''}`);
  if (trapMode !== 'stop') badgeParts.push(`fatal: ${trapMode}`);
  $('mode-badge').hidden = badgeParts.length === 0;
  $('mode-badge').textContent = badgeParts.join(' · ') || 'tolerant';
}
function computeDiagText() {
  diagTextValue = diagnosticsSummary({ rules: netRules.active(), installed: state.installed, info: state.info, report: state.lastReport, exit: state.lastExit, reports: state.reports, settings: state.settings, build: state.build, network: network.entries, webViews: [...webViews.summaryLines(), ...shares.summaryLines(), ...webAuth.summaryLines(), ...servicesUI.summaryLines()], steadyMemory: state.steadyMemory, failure: state.failure, traceTail: trace.lines.slice(-60), renderer: view.renderer, storedNotes: trace.lines.filter((l) => /stored data:|app data storage is unavailable|build check:/.test(l)), imageFiles: state.imageFiles, swiftcore: state.swiftcore, swiftLoaded: state.swiftLoaded, sysfwEvents: state.sysfwEvents ?? [], importAnalysis: state.importAnalysis, thrown: state.thrown, iconLogs: state.iconLogs, adsState: state.adsState, clientIdentities: state.clientIdentities, harReplay: harReplayPanel.status() });
  diagTextDirty = false;
  return diagTextValue;
}
function scheduleDiagSummary({ immediate = false } = {}) {
  diagTextDirty = true;
  diagDomDirty = true;
  if (!diagModal) {
    if (!diagTimer) diagTimer = setTimeout(() => { diagTimer = null; updateDiagBadges(); }, immediate ? 0 : 120);
    return;
  }
  if (immediate || diagModal) {
    if (diagTimer) { clearTimeout(diagTimer); diagTimer = null; }
    if (!diagMicroQueued) { diagMicroQueued = true; queueMicrotask(() => { diagMicroQueued = false; renderDiagSummary(); }); }
    return;
  }
  if (!diagTimer) diagTimer = setTimeout(() => { diagTimer = null; renderDiagSummary(); }, 250);
}
const seenIcons = new Set();
function recordIconLog(key, msg, { emitTrace = true } = {}) {
  if (!key || seenIcons.has(key) || seenIcons.size >= 300) return;
  seenIcons.add(key);
  state.iconLogs.push(msg);
  if (emitTrace) trace.append(`[icon] ${msg}`);
  scheduleDiagSummary();
}
function renderDiagSummary({ forceDom = false } = {}) {
  if (diagTimer) { clearTimeout(diagTimer); diagTimer = null; }
  updateDiagBadges();
  if (!forceDom && !diagModal) { diagTextDirty = true; diagDomDirty = true; return; }
  const text = computeDiagText();
  if (diagDomDirty || forceDom) { renderDiagSections($('diag-summary'), text); diagDomDirty = false; }
}
/** The summary's sections as collapsible blocks: PRIORITY, RESULT, Stop details and the short Next likely stops open, the others closed; a block the visitor opened or closed stays so across updates.
 *  The box's text is the copied text, character for character (the headings' "==" are hidden, not left out), so a selection or a test reads the same text. */
const diagOpen = new Map(), DIAG_OPEN = new Set(['PRIORITY', 'RESULT', 'Stop details', 'Where the time went', 'Next likely stops']);
function renderDiagSections(box, text) {
  const { head, sections } = diagnosticsSections(text);
  const span = (cls, t) => { const e = document.createElement('span'); e.className = cls; e.textContent = t; return e; };
  const nodes = [span('diag-head', head)];
  for (const s of sections) {
    const d = document.createElement('details'), sum = document.createElement('summary'), n = s.body.split('\n').length;
    d.className = 'diag-section'; d.dataset.section = s.title;
    sum.append(span('diag-eq', '== '), s.title, span('diag-eq', ' ==\n')); sum.dataset.lines = `${n} line${n === 1 ? '' : 's'}`;
    d.append(sum, span('diag-section-body', s.body));
    d.open = diagOpen.get(s.title) ?? DIAG_OPEN.has(s.title);
    d.addEventListener('toggle', () => diagOpen.set(s.title, d.open));
    nodes.push(document.createTextNode('\n\n'), d);
  }
  box.classList.add('diag-sections'); box.replaceChildren(...nodes);
}
/** Selects the whole summary (every section opened first, so a keyboard copy takes all of it), when the browser refuses the clipboard. */
function selectDiagText() { const box = $('diag-summary'); for (const d of box.querySelectorAll('details')) d.open = true; const r = document.createRange(); r.selectNodeContents(box); getSelection().removeAllRanges(); getSelection().addRange(r); }
/** The diagnostics summary in the page's modal (the box lives in #diag-park between two openings, so its ids always exist). */
let diagModal = null;
function openDiagnostics() {
  renderDiagSummary({ forceDom: true }); if (diagModal) return diagModal;
  const box = $('diag-box');
  diagModal = modalHost.open({ title: 'Diagnostics summary', size: 'large', content: box, label: $('diag-summary-badge').textContent, onClose: () => { $('diag-park').append(box); diagModal = null; } });
  return diagModal;
}
$('diag-open').addEventListener('click', () => openDiagnostics());
$('trace-summary').addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); openDiagnostics(); });
$('diag-copy-anon').addEventListener('click', async () => { try { await navigator.clipboard.writeText(withoutIdentity(state.diagText, state.info, bundleImageNames({ report: state.lastReport, importAnalysis: state.importAnalysis, info: state.info }))); $('diag-copy-status').textContent = 'Copied without the app\'s identity.'; } catch { $('diag-copy-status').textContent = 'The browser refused the clipboard.'; } });
$('diag-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(state.diagText); $('diag-copy-status').textContent = 'Copied.'; } catch { selectDiagText(); $('diag-copy-status').textContent = 'The browser refused the clipboard: the text is selected, copy it with the keyboard.'; } });
$('diag-download').addEventListener('click', () => { renderDiagSummary(); download(`ios-lab-diagnostics-${(state.info?.bundleId ?? 'run').replace(/[^A-Za-z0-9._-]+/g, '_')}.txt`, `${state.diagText}\n`); });
const appDataPanel = (() => {
  let real = null, loading = null;
  const ensure = () => {
    if (real) return Promise.resolve(real);
    return (loading ??= import('./app-data-panel.mjs?b=62b807821defaf0b886e7c499cf960196387a647').then(({ createAppDataPanel }) => {
      real = createAppDataPanel({
        $,
        modals: modalHost,
        getApp: () => state.info,
        getBundle: () => state.bundle,
        getEngine: () => state.engine,
        isRunning: () => state.running,
        isExtraDevice: () => !!fleet.instance,
        onTrace: (msg) => trace.append(msg),
      });
      return real;
    }));
  };
  const dataSec = $('cp-sec-data');
  dataSec?.addEventListener('toggle', () => { if (dataSec.open && state.info && !state.info.notAnApp) ensure().then((p) => p.refresh()); });
  $('appdata-open')?.addEventListener('click', () => { if (!real) ensure().then((p) => p.open()); });
  return {
    refresh({ lazy = false } = {}) {
      if (lazy && !real && !dataSec?.open) return Promise.resolve(null);
      return ensure().then((p) => p.refresh());
    },
    open: (opts) => ensure().then((p) => p.open(opts)),
    openPrefs: (name) => ensure().then((p) => p.openPrefs(name)),
    openDatabase: (name) => ensure().then((p) => p.openDatabase(name)),
    openKeychain: () => ensure().then((p) => p.openKeychain()),
    openFiles: (path) => ensure().then((p) => p.openFiles(path)),
    get overview() { return real?.overview ?? null; },
    reset() {
      if (real) { real.reset(); return; }
      if ($('appdata-summary')) $('appdata-summary').textContent = '—';
      if ($('appdata-note')) $('appdata-note').textContent = 'Open an app to inspect and edit its UserDefaults, SQLite databases, Keychain and files.';
      if ($('appdata-open')) $('appdata-open').disabled = true;
    },
  };
})();
let debugResumeAction = null;
$('debug-paused')?.addEventListener('click', () => toolDock.open('code'));
$('dpo-resume')?.addEventListener('click', () => debugResumeAction?.());
function setPausedChrome(info) {
  debugResumeAction = info?.resume ?? null;
  const chip = $('debug-paused'), ov = $('debug-paused-overlay'), where = $('dpo-where');
  if (chip) {
    chip.hidden = !info;
    chip.textContent = info ? `Paused · ${info.reason}` : 'Paused in debugger';
  }
  if (ov) ov.hidden = !info;
  if (where) where.textContent = info ? `${info.where} (${info.thread})` : '';
}
const codePanel = (() => {
  const root = $('code-browser');
  const countEl = root?.querySelector('.cb-count');
  let real = null, loading = null;
  const pending = { info: null, deferStatic: false, loaded: null, running: false, runDeferStatic: false, paused: null, resolvedBreakpoints: null };
  const updateBadge = () => {
    if (!countEl || real) return;
    if (!pending.info || pending.info.notAnApp) countEl.textContent = 'no app';
    else if (pending.paused) countEl.textContent = 'paused';
    else if (pending.loaded?.length) countEl.textContent = `${pending.loaded.length} images`;
    else countEl.textContent = `${pending.info.images?.length ?? 1} images`;
  };
  const ensure = () => {
    if (real) return Promise.resolve(real);
    return (loading ??= import('./code-browser.mjs?b=62b807821defaf0b886e7c499cf960196387a647').then(({ createCodeBrowser }) => {
      real = createCodeBrowser({
        root,
        getBundle: () => state.bundle,
        getEngine: () => state.engine,
        onBreakpointsChange: (specs) => { state.engine?.debugSetBreakpoints?.(specs)?.catch?.(() => {}); },
        onDebugCommand: (cmd) => { state.engine?.debugCommand?.(cmd)?.catch?.(() => {}); },
        onPausedChange: setPausedChrome,
      });
      if (pending.info) real.setApp(pending.info, { deferStatic: pending.deferStatic });
      if (pending.loaded !== null) real.setLoaded(pending.loaded);
      if (pending.running) real.setRunning(true);
      else if (pending.runDeferStatic) real.setRunning(false, { deferStatic: true });
      if (pending.resolvedBreakpoints) real.setResolvedBreakpoints(pending.resolvedBreakpoints);
      if (pending.paused) real.setPaused(pending.paused);
      return real;
    }));
  };
  root?.addEventListener('toggle', () => { if (root.open) ensure(); });
  return {
    setApp(info, opts = {}) {
      pending.info = info; pending.deferStatic = !!opts.deferStatic; pending.loaded = null; pending.running = false; pending.paused = null;
      if (real) real.setApp(info, opts);
      else { updateBadge(); if (root?.open) ensure(); }
    },
    setLoaded(images) {
      pending.loaded = images;
      if (real) real.setLoaded(images);
      else { updateBadge(); if (root?.open) ensure(); }
    },
    setRunning(v, opts = {}) {
      pending.running = !!v; pending.runDeferStatic = !!opts.deferStatic;
      if (!pending.running) pending.paused = null;
      if (real) real.setRunning(v, opts);
      else { updateBadge(); if (root?.open) ensure(); }
    },
    setPaused(snap) {
      pending.paused = snap;
      if (real) real.setPaused(snap);
      else { updateBadge(); if (snap) ensure(); }
    },
    setResumed() {
      pending.paused = null;
      if (real) real.setResumed();
      else { setPausedChrome(null); updateBadge(); }
    },
    setResolvedBreakpoints(list) {
      pending.resolvedBreakpoints = list;
      if (real) real.setResolvedBreakpoints(list);
      else if (Array.isArray(list) && list.length) ensure();
    },
    getBreakpoints() { return real ? real.getBreakpoints() : []; },
    openClass(name, opts) { return ensure().then((p) => p.openClass(name, opts)); },
    openDebugger() { if (root) root.open = true; return ensure().then((p) => p.openDebugger()); },
  };
})();
// Layout: SwiftUI component hierarchy + UIKit view hierarchy inspector (layout-panel.mjs, lazy-loaded on open)
const layoutPanel = (() => {
  const root = $('compose-inspector');
  let real = null, loading = null;
  const pending = { appSet: false, running: false };
  const ensure = () => {
    if (real) return Promise.resolve(real);
    return (loading ??= import('./layout-panel.mjs?b=62b807821defaf0b886e7c499cf960196387a647').then(({ createLayoutPanel }) => {
      real = createLayoutPanel({
        root,
        getEngine: () => state.engine,
        getScreen: () => ({ canvas: $('ios-canvas'), width: state.lastFrame?.width ?? view.geometry?.width ?? null, height: state.lastFrame?.height ?? view.geometry?.height ?? null }),
        getFrame: () => state.lastFrame,
        onOpenClass: (className) => { toolDock.open('code'); codePanel.openClass?.(className); },
      });
      if (pending.appSet) real.setApp();
      if (pending.running) real.setRunning(true);
      if (root?.open) real.refresh();
      return real;
    }));
  };
  root?.addEventListener('toggle', () => { if (root.open) ensure(); });
  return {
    setRunning(v) {
      pending.running = !!v;
      if (real) real.setRunning(v);
      else if (pending.running && root?.open) ensure();
    },
    setApp() {
      pending.appSet = true; pending.running = false;
      if (real) real.setApp();
    },
    trim() { real?.trim?.(); },
    frameArrived() { if (real) real.frameArrived(); else if (root?.open && pending.running) ensure(); },
    refresh() { return ensure().then((p) => p.refresh()); },
    get tree() { return real?.tree ?? null; },
    get state() { return real?.state ?? null; },
  };
})();
// tabs a published site may leave out (build-info.json "tabs"): hidden until build-info.json is read, so a tab the site leaves out is never shown
const OPTIONAL_TABS = { examples: 'scenario-catalog', diagnostics: 'diagnostics' };
for (const id of Object.values(OPTIONAL_TABS)) $(id).hidden = true;
// The bottom tabs follow the Android lab's order (its src/app.js tool dock): what the run reports first (Execution log, Logcat -> Console, Network), then the
// device's own tools (Terminal: adb there, simctl here), Examples, the inspectors (Layout, Code) and Extensions last. Diagnostics (the run's report, read from
// the log) sits after Network, closing the reports. App data (Preferences, SQLite, Keychain, Files) lives in Controls › Files and data › App data modal, matching
// the Android lab. tests/extensions.test.mjs checks the order.
const toolDock = createToolDock({ root: $('tool-dock'), tools: [
  { id: 'trace', label: 'Execution log', icon: '☰', details: $('trace'), count: $('trace-count') },
  { id: 'logcat', label: 'Console', icon: '▤', details: $('logcat'), count: $('logcat').querySelector('.logcat-count') },
  { id: 'netlog', label: 'Network', icon: '⇅', details: $('netlog'), count: $('netlog').querySelector('.netlog-count') },
  { id: 'diagnostics', label: 'Diagnostics', icon: '⚑', details: $('diagnostics'), count: $('diagnostics').querySelector('.dg-count') },
  { id: 'terminal', label: 'Terminal', icon: '>_', details: $('simctl-terminal') },
  { id: 'examples', label: 'Examples', icon: '▤', details: $('scenario-catalog'), count: $('catalog-count') },
  { id: 'compose', label: 'Layout', icon: '◫', details: $('compose-inspector'), count: $('compose-inspector').querySelector('.ci-count') },
  { id: 'code', label: 'Code', icon: '{}', details: $('code-browser'), count: $('code-browser').querySelector('.cb-count') },
  { id: 'plugins', label: 'Extensions', icon: '⧉', details: $('plugins-output'), count: $('plugins-output').querySelector('.po-count') },
] });

// -------------------------------------------------------------------------------------------------------------- status
function setStatus(message, kind = '') { $('status-text').textContent = message; $('status-dot').className = kind; }
function showError(title, message, detail, retry = null) {
  $('error-title').textContent = title; $('error-message').textContent = message; $('error-panel').hidden = false;
  const again = $('error-retry'); again.hidden = !retry; again.onclick = retry ? () => { hideError(); retry(); } : null;
  const d = $('error-diagnostics'); d.hidden = !detail; $('error-detail').hidden = !detail; $('error-detail').textContent = detail ?? '';
}
$('error-close').addEventListener('click', () => { $('error-panel').hidden = true; });
const hideError = () => { $('error-panel').hidden = true; };

// ----------------------------------------------------------------------------------------------------------- device view
const deviceState = { zoom: null };
/** The status line under the Rendering select. */
function rendererStatus(r) {
  if (r.path === 'gpu') return `GPU: drawing on ${r.adapter}; falls back automatically to CPU if unavailable.`;
  if (r.requested === 'gpu') return `CPU (auto fallback): ${r.reason ?? 'WebGPU unavailable'}.`;
  return 'CPU: the default path; the trace says which path ran.';
}
/** The trace's line for the renderer: which path draws the frames and why (Controls › Execution › Rendering). */
function rendererLine(r) {
  if (r.path === 'gpu') return `rendering: GPU (WebGPU) on ${r.adapter}: layers, opacity, blend modes, clips, masks, blurs and shadows composited on the GPU; shapes, text and images rasterized by the same 2D canvas code as the CPU path`;
  if (r.requested === 'gpu') return `rendering: CPU (2D canvas): automatic fallback from GPU (${r.reason ?? 'WebGPU unavailable'})`;
  return 'rendering: CPU (2D canvas)';
}
/** The renderer's counts for the trace at the end of a run: frames per path, what the GPU path left to the 2D code, the main thread's paint time. */
function rendererStatsLine(r) {
  const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }, ms = (a) => (med(a) === null ? '' : ` (median ${med(a).toFixed(1)} ms on the main thread)`);
  const g = r.gpuStats, parts = [`${r.frames.gpu} frame${r.frames.gpu === 1 ? '' : 's'} on the GPU${ms(r.paintMs.gpu)}`, `${r.frames.cpu} on the CPU${ms(r.paintMs.cpu)}`, ...(r.frames.headless ? [`${r.frames.headless} skipped (headless)`] : [])];
  const why = Object.entries(r.cpuFrameReasons).map(([k, n]) => `${n} because of ${k}`); if (why.length) parts.push(`of those on the CPU: ${why.join(', ')}`);
  if (g) { parts.push(`${g.layersGpu} layers composited on the GPU, ${g.layersFlattened} drawn by the 2D path${Object.keys(g.flattenReasons).length ? ` (${Object.entries(g.flattenReasons).map(([k, n]) => `${n} with ${k}`).join(', ')})` : ''}`); parts.push(`${g.rasterized} runs rasterized, ${g.cacheHits} reused from the previous frame`); }
  return `rendering stats: ${parts.join('; ')}`;
}
const view = createDeviceView({ $, deviceState, onRenderer: (r) => { trace.append(rendererLine(r)); state.renderer = r; const st = document.getElementById('vm-renderer-status'); if (st) st.textContent = rendererStatus(r); }, onPaintSkipped: (skipped) => { for (const s of skipped) if (/image|bitmap|symbol/i.test(s)) recordIconLog(`skip|${s}`, `paint skipped: ${s}`); }, input: {
  pointer: (kind, x, y, t, extra) => state.running && state.engine?.pointer(kind, x, y, t, extra),
  wheel: (x, y, dx, dy, t) => state.running && state.engine?.wheel(x, y, dx, dy, t),
  key: (kind, key, code, mods, text) => state.running && state.engine?.key(kind, key, code, mods, text),
} });
$('ios-device').hidden = false;
document.fonts?.addEventListener?.('loadingdone', () => view.resourcesChanged());   // a web font that finished loading draws text differently: the GPU renderer rasterizes again
createDeviceZoom({ stage: $('preview-stage'), deviceState, refit: () => view.fitDevice(), shownScale: () => Number($('ios-device').style.getPropertyValue('--scale')) || 0.7 });
createDeviceFullscreen({ stage: $('preview-stage'), openButton: $('fullscreen-button'), closeButton: $('fullscreen-close'), deviceState, refit: () => view.fitDevice() });

// ------------------------------------------------------------------------------------------------------------- settings
const fill = (select, options, valueKey = 0, textKey = 1) => { select.replaceChildren(...options.map((o) => { const op = document.createElement('option'); op.value = Array.isArray(o) ? o[valueKey] : o; op.textContent = Array.isArray(o) ? o[textKey] : o; return op; })); };
fill($('dev-screen'), [...DEVICES.map((d) => [d.id, `${d.name} · ${d.width} × ${d.height} pt`]), ['custom', 'Custom size…']]);
fill($('dev-locale'), LANGUAGES); fill($('dev-region'), REGIONS); fill($('dev-tz'), TIME_ZONES);
// Custom size fields are added next to the screen select (same pattern as the Android page's custom screen)
{
  const box = document.createElement('div'); box.id = 'dev-custom-screen'; box.className = 'cp-custom-screen'; box.hidden = true;
  box.innerHTML = '<div class="cp-custom-row"><label for="dev-custom-w">Width</label><input id="dev-custom-w" type="number" min="100" max="4096" step="1" inputmode="numeric"><span aria-hidden="true">×</span><label for="dev-custom-h">Height</label><input id="dev-custom-h" type="number" min="100" max="4096" step="1" inputmode="numeric"><select id="dev-custom-scale" aria-label="Scale"><option value="1">@1x</option><option value="2">@2x</option><option value="3">@3x</option></select></div>';
  $('dev-screen').closest('.cp-item').after(box);
}

const binds = [
  ['dev-screen', 'value', (s, v) => { s.device = v; }, (s) => s.device],
  ['dev-orientation', 'value', (s, v) => { s.orientation = v; }, (s) => s.orientation],
  ['dev-font', 'num', (s, v) => { s.dynamicType = v; }, (s) => s.dynamicType],
  ['dev-dark', 'checked', (s, v) => { s.dark = v; }, (s) => s.dark],
  ['dev-reduce-motion', 'checked', (s, v) => { s.reduceMotion = v; }, (s) => s.reduceMotion],
  ['dev-locale', 'value', (s, v) => { s.locale = v; }, (s) => s.locale],
  ['dev-region', 'value', (s, v) => { s.region = v; }, (s) => s.region],
  ['dev-tz', 'value', (s, v) => { s.timeZone = v; }, (s) => s.timeZone],
  ['vm-swiftui', 'value', (s, v) => { s.swiftuiConfig = v; }, (s) => s.swiftuiConfig],
  ['vm-args', 'value', (s, v) => { s.launchArgs = v; }, (s) => s.launchArgs],
  ['vm-clock', 'value', (s, v) => { s.clock = v; }, (s) => s.clock],
  ['vm-renderer', 'value', (s, v) => { s.renderer = v; }, (s) => s.renderer],
  ['vm-headless-render', 'checked', (s, v) => { if (URL_HEADLESS === null) s.headlessRender = v; }, (s) => headlessForLoad(s)],
  ['vm-tcache', 'checked', (s, v) => { s.translationCache = v; }, (s) => s.translationCache],
  ['vm-systcache', 'checked', (s, v) => { s.systemTranslationCache = v; }, (s) => s.systemTranslationCache === true],   // the shipped translation cache of the system libraries (off by default; also ?engine-query=systcache=1)
  ['vm-syswarm', 'checked', (s, v) => { s.systemImageWarm = v; if (!v) { sysWarm?.stop(); engines.binary?.stopWarm?.(); } }, (s) => s.systemImageWarm !== false],   // the page's idle warm-up of the system image (engines/binary/sysimage-warm.mjs)
  ['vm-keepworker', 'checked', (s, v) => { state.keepWorker = v; store.set(KEEPWORKER_KEY, v); }, () => keepWorkerParam !== '0' && (state.keepWorker === true || keepWorkerQuery)],   // kept outside the settings object: read at the next Stop and Run
  ['dev-hour24', 'checked', (s, v) => { s.hour24 = v; }, (s) => s.hour24],
  ['dev-clock-mode', 'value', (s, v) => { s.statusClock = v; }, (s) => s.statusClock],
  ['dev-clock-fixed', 'value', (s, v) => { s.statusTime = v; }, (s) => s.statusTime],
  ['dev-battery', 'num', (s, v) => { s.battery = v; }, (s) => s.battery],
  ['dev-charging', 'checked', (s, v) => { s.charging = v; }, (s) => s.charging],
  ['dev-arm64-translate', 'checked', (s, v) => { s.arm64Translate = v; }, (s) => s.arm64Translate],
  ['vm-compiler-workers', 'checked', (s, v) => { s.translateOnWorkers = v; }, (s) => tcompileParam !== null ? tcompileParam === 'worker' : s.translateOnWorkers === true],   // Translate on compiler Workers (off by default; ?engine-query=tcompile=worker wins)
  ['vm-cgwasm', 'checked', (s, v) => { s.cgRasterWasm = v; }, (s) => cgwasmParam !== null ? cgwasmParam === '1' : s.cgRasterWasm === true],   // CoreGraphics' rasterizer as native WebAssembly (off by default; ?engine-query=cgwasm=1 wins)
  ['vm-parallel-threads', 'checked', (s, v) => { s.parallelThreads = v; }, (s) => s.parallelThreads !== false],
  ['dev-network', 'value', (s, v) => { s.network.connectivity = v; }, (s) => s.network.connectivity],
  ['dev-net-condition', 'value', (s, v) => { s.network.condition = { ...s.network.condition, profile: v }; }, (s) => s.network.condition?.profile ?? 'normal'],
  ['dev-net-latency', 'num', (s, v) => { s.network.condition = { ...s.network.condition, profile: 'custom', latencyMs: v }; }, (s) => s.network.condition?.latencyMs ?? 0],
  ['dev-net-bandwidth', 'num', (s, v) => { s.network.condition = { ...s.network.condition, profile: 'custom', bandwidthKbps: v }; }, (s) => s.network.condition?.bandwidthKbps ?? 0],
  ['dev-net-loss', 'num', (s, v) => { s.network.condition = { ...s.network.condition, profile: 'custom', packetLossPct: v }; }, (s) => s.network.condition?.packetLossPct ?? 0],
  ['dev-hosts-all', 'checked', (s, v) => { s.network.allowAll = v; }, (s) => s.network.allowAll],
  ['dev-hosts', 'value', (s, v) => { s.network.hosts = v; }, (s) => s.network.hosts],
  ['dev-proxy', 'value', (s, v) => { s.network.proxy = v; }, (s) => s.network.proxy],
  ['dev-client-cert', 'value', (s, v) => { s.network.clientCertHosts = v; }, (s) => s.network.clientCertHosts],
  ['dev-client-cert-auto', 'checked', (s, v) => { s.network.clientCertAuto = v; }, (s) => s.network.clientCertAuto === true],
  ['vm-engine', 'value', (s, v) => { s.engine = v; }, (s) => s.engine],
  ['vm-memory', 'num', (s, v) => { s.memoryMiB = v; }, (s) => s.memoryMiB],
  ['tolerate-missing', 'value', (s, v) => { s.tolerate = v; }, (s) => s.tolerate],
  ['fatal-trap-mode', 'value', (s, v) => { s.fatalTrapMode = v; }, (s) => s.fatalTrapMode ?? 'stop'],
  ['fault-report', 'checked', (s, v) => { s.faultReport = v; }, (s) => s.faultReport === true],
  ['thrown-errors', 'checked', (s, v) => { s.thrownErrors = v; }, (s) => s.thrownErrors !== false],
  ['vm-event-time', 'num', (s, v) => { s.eventSeconds = v; }, (s) => s.eventSeconds],
  ['keep-app-data', 'checked', (s, v) => { s.keepContainer = v; }, (s) => s.keepContainer],
  ['dev-frame-graph', 'checked', (s, v) => { s.frameGraph = v; }, (s) => s.frameGraph],
  ['dev-safe-area', 'checked', (s, v) => { s.safeArea = v; }, (s) => s.safeArea],
  ['dev-layout-bounds', 'checked', (s, v) => { s.layoutBounds = v; }, (s) => s.layoutBounds === true],   // page overlay of the frame's element bounds (layout-bounds.mjs)
  ['cam-source', 'value', (s, v) => { s.camera = v; }, (s) => s.camera],
  ['loc-enabled', 'checked', (s, v) => { s.location.enabled = v; }, (s) => s.location.enabled],
  ['loc-lat', 'value', (s, v) => { s.location.latitude = v; }, (s) => s.location.latitude],
  ['loc-lon', 'value', (s, v) => { s.location.longitude = v; }, (s) => s.location.longitude],
  ['loc-acc', 'value', (s, v) => { s.location.accuracy = v; }, (s) => s.location.accuracy],
  ['dev-custom-w', 'num', (s, v) => { s.custom.width = v; }, (s) => s.custom.width],
  ['dev-custom-h', 'num', (s, v) => { s.custom.height = v; }, (s) => s.custom.height],
  ['dev-custom-scale', 'num', (s, v) => { s.custom.scale = v; }, (s) => s.custom.scale],
  ['dev-module', 'value', (s, v) => { s.devModule = v; }, (s) => s.devModule],
  ['dev-sample', 'num', (s, v) => { s.devSample = v; }, (s) => s.devSample],
];
// settings read when the app starts: changed while it runs, they offer Relaunch (the others reach the running app at once)
const LAUNCH_SETTINGS = new Set(['vm-clock', 'vm-swiftui', 'vm-args', 'vm-tcache', 'vm-systcache', 'dev-arm64-translate', 'vm-compiler-workers', 'vm-cgwasm', 'vm-parallel-threads', 'tolerate-missing', 'keep-app-data', 'vm-memory', 'dev-locale', 'dev-region', 'dev-tz', 'vm-engine']);
const readControl = (el, kind) => (kind === 'checked' ? el.checked : kind === 'num' ? Number(el.value) : el.value);
function syncControls() {
  const s = state.settings;
  for (const [id, kind, , get] of binds) { const el = $(id); if (!el) continue; const v = get(s); if (kind === 'checked') el.checked = !!v; else el.value = String(v); }
  if ($('vm-headless-render')) $('vm-headless-render').disabled = URL_HEADLESS !== null;
  if ($('dev-net-condition-custom')) $('dev-net-condition-custom').hidden = (s.network.condition?.profile ?? 'normal') !== 'custom';
  $('dev-custom-screen').hidden = s.device !== 'custom';
  $('dev-font-out').textContent = DYNAMIC_TYPE[s.dynamicType].label; $('dev-battery-out').textContent = `${s.battery}%`;
  const g = geometryFor(s);
  $('dev-screen-note').textContent = `${g.name}: ${g.width} × ${g.height} pt at ${g.scale}x, safe area ${g.safeArea.top}/${g.safeArea.leading}/${g.safeArea.bottom}/${g.safeArea.trailing}. ${g.measured ? (g.landscape && !g.landscapeMeasured ? 'Portrait values measured in the iOS Simulator; landscape insets are derived by rotation.' : 'Measured in the iOS Simulator.') : 'Size and scale are the published logical resolution; insets and corner radius are estimates.'}`;
  { const sel = $('vm-swiftui'), debug = sel.querySelector('option[value="debug"]'); debug.disabled = debug.hidden = !!state.releaseOnly; if (state.releaseOnly) sel.value = 'release'; sel.title = state.releaseOnly ? `This site serves the release SwiftUI image only (${state.releaseOnly})${s.swiftuiConfig === 'debug' ? '; your saved choice, Debug, runs as Release here' : ''}` : ''; }
  $('dev-module').placeholder = DEFAULT_MODULE;
  $('dev-engine-box').hidden = s.engine !== 'source-dev';
  $('vm-engine-note').textContent = s.engine === 'binary' ? 'Binary engine: runs the dropped program\'s own arm64 code on the lab\'s AArch64 engine, over the open Swift runtime and Objective-C runtime. A command-line program runs to its exit; an app that needs a framework the engine does not have yet stops by name (device view and Diagnostics). No frame is ever invented.' : 'Source-built module: a SwiftUI program compiled from source (development only). It is not the app you dropped.';
  showClientCertState();
}
// Show layout bounds: the outlines of the current frame's elements, an overlay of the page over the screen (layout-bounds.mjs); a different screen size drops them until the next frame
const layoutBoundsOverlay = createLayoutBoundsOverlay({ screen: $('ios-screen'), getGeometry: () => view.geometry, noteEl: $('layout-bounds-note') });
let lbGeomKey = null;
const lbKey = () => { const g = view.geometry; return g ? `${g.width}x${g.height}` : null; };
function syncLayoutBounds() {
  const on = state.settings.layoutBounds === true, same = lbKey() === lbGeomKey;
  if (on && layoutBoundsOverlay.enabled && !same) { layoutBoundsOverlay.setEnabled(true, null); layoutBoundsOverlay.clear(); return; }
  layoutBoundsOverlay.setEnabled(on, state.lastFrame); if (on) lbGeomKey = lbKey();
}
function applySettings({ pushToEngine = true } = {}) {
  state.lastPaintedBinHash = null;
  saveSettings(state.settings);
  view.apply(state.settings, { headlessRender: headlessForLoad() }); syncControls(); syncLayoutBounds(); renderRelayCommand();
  const nextHeadless = headlessForLoad();
  const headlessChanged = nextHeadless !== lastHeadlessApplied;
  lastHeadlessApplied = nextHeadless;
  if (headlessChanged) {
    if (state.running) view.setHeadlessBadge(nextHeadless);
    if (pushToEngine && state.running && state.engine?.setHeadless) {
      trace.append(`Headless rendering (on-demand) ${nextHeadless ? 'enabled' : 'disabled'}`);
      state.engine.setHeadless(nextHeadless).then(() => {
        if (!nextHeadless && state.running && state.lastFrame && (state.lastFrame.headless || !view.hasPainted)) {
          paintMaterializedFrame(state.lastFrame, { keepHeadlessBadge: false });
        }
      }).catch(() => {});
    }
  }
  if (pushToEngine && state.running) {
    // only a changed device configuration is sent: a settings field losing focus must not repaint the app (the development engine answers setDevice with a render)
    { const config = deviceConfigFor(state.settings), key = JSON.stringify(config); if (key !== state.lastDeviceSent) { state.lastDeviceSent = key; state.engine.setDevice(config); } }
    // a different screen size reaches the running app as a resize (the Worker's setDevice sends a 'screen' event: UIKit's size transition, SwiftUI's scene at the new size); the app is not
    // launched again. ?engine-query=liveresize=0 keeps the earlier behavior (the app started again with the new surface), for comparison
    const g = geometryFor(state.settings);
    if (state.settings.engine === 'binary' && state.runGeom && (g.width !== state.runGeom.width || g.height !== state.runGeom.height || g.scale !== state.runGeom.scale)) {
      if (engineQueryParams.get('liveresize') === '0' && !state.restarting) {
        state.restarting = true; trace.append(`device size changed to ${g.width} × ${g.height}: restarting the app with the new surface (?engine-query=liveresize=0)`);
        stopEngine().then(() => run()).finally(() => { state.restarting = false; });
      } else if (!state.restarting) { trace.append(`device size changed to ${g.width} × ${g.height} at ${g.scale}x: the running app is resized (not launched again)`); state.runGeom = g; }
    }
  }
  setHomeText();
}
for (const [id, kind, set] of binds) {
  $(id)?.addEventListener(kind === 'value' && $(id).tagName !== 'SELECT' ? 'input' : 'change', () => {
    if (kind === 'num' && $(id).type === 'range') { /* handled by input below */ }
    set(state.settings, readControl($(id), kind)); state.settings = sanitizeSettings(state.settings); applySettings();
    if (id === 'vm-engine') updateRunButton(); if (state.running && LAUNCH_SETTINGS.has(id)) { $('relaunch-note').hidden = false; $('relaunch-text').textContent = 'Settings changed that apply at launch.'; } if (id === 'fatal-trap-mode') { state.engine?.debugSetFatalTrapMode?.(state.settings.fatalTrapMode).catch(() => {}); renderDiagSummary(); } if (id === 'tolerate-missing') renderDiagSummary();
  });
  if ($(id)?.type === 'range') $(id).addEventListener('input', () => { set(state.settings, readControl($(id), kind)); state.settings = sanitizeSettings(state.settings); applySettings(); if (id === 'dev-font') pushEnvironment(); });
}
$('device-reset').addEventListener('click', () => { state.settings = sanitizeSettings(DEFAULT_SETTINGS); applySettings(); adsPanel.render(); if (state.running && state.engine?.setAdsConfig) state.engine.setAdsConfig(state.settings.ads).then((st) => { if (st) { state.adsState = st; adsPanel.updateState(st); } }, () => {}); netRules.refreshHostMap(); pushEnvironment(); $('device-status').textContent = 'Defaults restored.'; });

// configuration export / import: the device settings and what the Controls keep for the open app
// one JSON document: { format: 'ios-lab-config', version: 1, exportedAt, settings, permissions, package?: { name, mocks, blockedCalls }, plugins?: [...] }; a file
// written before the package or plugins part existed still imports (it changes no mock, rule or plugin)
$('cfg-export').addEventListener('click', () => {
  const pkg = netRules.exportPackage(), plugins = pluginsPanel?.list?.() ?? [];
  const doc = { format: 'ios-lab-config', version: 1, exportedAt: new Date().toISOString(), settings: state.settings, permissions: state.perms, ...(pkg ? { package: pkg } : {}), ...(plugins.length ? { plugins } : {}) };
  download(`ios-lab-config${pkg ? `-${pkg.name.replace(/[^A-Za-z0-9._-]+/g, '_')}` : ''}.json`, JSON.stringify(doc, null, 2), 'application/json');
  $('cfg-status').textContent = `Configuration exported: device settings${pkg ? `, and for ${pkg.name}: permissions, ${pkg.mocks.length} mock${pkg.mocks.length === 1 ? '' : 's'}, ${pkg.blockedCalls.length} blocked call rule${pkg.blockedCalls.length === 1 ? '' : 's'}` : ''}${plugins.length ? `, ${plugins.length} extension${plugins.length === 1 ? '' : 's'}` : ''}.`;
});
$('cfg-import').addEventListener('click', () => $('cfg-import-file').click());
$('cfg-import-file').addEventListener('change', async () => {
  const file = $('cfg-import-file').files[0]; $('cfg-import-file').value = ''; if (!file) return;
  try {
    const doc = JSON.parse(await file.text());
    if (doc?.format !== 'ios-lab-config' || doc.version !== 1 || typeof doc.settings !== 'object') throw new Error('not a file saved with Export (format ios-lab-config, version 1)');
    const problem = netRules.checkPackage(doc.package); if (problem) throw new Error(problem);
    const next = sanitizeSettings(doc.settings);
    state.settings = next; netRules.importPackage(doc.package); netRules.refreshHostMap(); if (doc.permissions && typeof doc.permissions === 'object') state.perms = Object.fromEntries(Object.entries(doc.permissions).filter(([, v]) => ['ask', 'allow', 'deny'].includes(v)));
    if (Array.isArray(doc.plugins) && doc.plugins.length) pluginsPanel?.upsert?.(doc.plugins);
    applySettings(); adsPanel.render(); if (state.running && state.engine?.setAdsConfig) state.engine.setAdsConfig(state.settings.ads).then((st) => { if (st) { state.adsState = st; adsPanel.updateState(st); } }, () => {}); renderPermissions(); pushEnvironment(); $('cfg-status').textContent = 'Configuration imported.';
  } catch (error) { $('cfg-status').textContent = `Nothing changed: ${error.message}`; }
});
// Reset lab settings (lab-settings-reset.mjs): after a confirmation that says what is reset and what is kept, removes the stored settings and preferences, unregisters
// the Cross-origin isolation Service Worker if one is registered, and reloads the page, which then starts with the current defaults. The trace of the reloaded page
// says what was reset (a one-shot note in sessionStorage). Restore defaults (Execution) is different: it resets the device settings object in place, without a reload.
$('cfg-reset').addEventListener('click', () => {
  const box = document.createElement('div'); box.className = 'reset-settings';
  const para = (text) => { const p = document.createElement('p'); p.textContent = text; return p; };
  const list = (items) => { const ul = document.createElement('ul'); for (const t of items) { const li = document.createElement('li'); li.textContent = t; ul.append(li); } return ul; };
  const heading = (text) => { const h = document.createElement('h3'); h.textContent = text; return h; };
  box.append(para('The page reloads with the current defaults of every setting. An app that is running stops.'),
    heading('Reset (removed from this browser)'), list(SETTINGS_KEYS.map(([, what]) => what)),
    heading('Kept'), list(KEPT),
    para('Options given in the page address (?engine-query=…) are not stored and still apply after the reload.'));
  const actions = document.createElement('div'); actions.className = 'reset-settings-actions';
  const cancel = document.createElement('button'), confirmButton = document.createElement('button');
  cancel.type = confirmButton.type = 'button'; cancel.className = 'cp-button'; cancel.textContent = 'Cancel'; cancel.id = 'cfg-reset-cancel';
  confirmButton.className = 'cp-button primary'; confirmButton.textContent = 'Reset and reload'; confirmButton.id = 'cfg-reset-confirm';
  actions.append(cancel, confirmButton); box.append(actions);
  const modal = modalHost.open({ title: 'Reset lab settings?', size: 'small', content: box });
  cancel.addEventListener('click', () => modal.close('cancel'));
  confirmButton.addEventListener('click', async () => {
    confirmButton.disabled = cancel.disabled = true; confirmButton.textContent = 'Resetting…';
    let coiUnregistered = false;
    try {
      if ('serviceWorker' in navigator) for (const reg of await navigator.serviceWorker.getRegistrations()) if (/coi-sw\.js(?:\?|$)/.test(reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '') && await reg.unregister()) coiUnregistered = true;
    } catch { /* no Service Worker access here: nothing registered to remove */ }
    const removed = resetStoredSettings();
    try { sessionStorage.setItem(RESET_NOTE_KEY, JSON.stringify({ removed, coiUnregistered })); } catch { /* the reloaded page cannot say it; the reset still happens */ }
    trace.append(resetTraceLine({ removed, coiUnregistered }));
    location.reload();
  });
});
{ let note = null; try { note = JSON.parse(sessionStorage.getItem(RESET_NOTE_KEY) ?? 'null'); sessionStorage.removeItem(RESET_NOTE_KEY); } catch { /* no note */ }
  if (note) { trace.append(resetTraceLine(note)); $('cfg-status').textContent = 'Lab settings reset: every setting is at its default.'; } }

// ---------------------------------------------------------------------------------------------------------- permissions
const PERMISSION_NAMES = { NSCameraUsageDescription: 'Camera', NSMicrophoneUsageDescription: 'Microphone', NSPhotoLibraryUsageDescription: 'Photos', NSPhotoLibraryAddUsageDescription: 'Photos (add only)', NSLocationWhenInUseUsageDescription: 'Location (when in use)', NSLocationAlwaysAndWhenInUseUsageDescription: 'Location (always)', NSContactsUsageDescription: 'Contacts', NSCalendarsUsageDescription: 'Calendars', NSRemindersUsageDescription: 'Reminders', NSBluetoothAlwaysUsageDescription: 'Bluetooth', NSFaceIDUsageDescription: 'Face ID', NSUserTrackingUsageDescription: 'Tracking', NSMotionUsageDescription: 'Motion', NSSpeechRecognitionUsageDescription: 'Speech recognition', NSLocalNetworkUsageDescription: 'Local network' };
function renderPermissions() {
  const list = $('perms-list'), info = state.info;
  const keys = info && !info.notAnApp ? info.privacyUsage ?? [] : [];
  list.replaceChildren();
  $('perms-empty').hidden = !!info && !info.notAnApp;
  $('perms-summary').textContent = !info || info.notAnApp ? 'no app' : `${keys.length} declared`;
  $('perms-reset').disabled = !keys.length;
  if (info && !info.notAnApp && !keys.length) { const p = document.createElement('p'); p.className = 'cp-note'; p.textContent = 'The app declares no privacy usage descriptions.'; list.append(p); }
  for (const key of keys) {
    const row = document.createElement('div'); row.className = 'perm-row';
    const label = document.createElement('label'); label.htmlFor = `perm-${key}`; label.innerHTML = ''; label.append(PERMISSION_NAMES[key] ?? key.replace(/^NS|UsageDescription$/g, ''));
    const small = document.createElement('small'); small.textContent = key; label.append(small);
    const select = document.createElement('select'); select.id = `perm-${key}`;
    for (const [v, t] of [['ask', 'Ask'], ['allow', 'Allow'], ['deny', "Don't allow"]]) { const o = document.createElement('option'); o.value = v; o.textContent = t; select.append(o); }
    select.value = state.perms[key] ?? 'ask';
    select.addEventListener('change', () => { state.perms[key] = select.value; savePerms(); pushEnvironment(); });
    row.append(label, select); list.append(row);
  }
}
const permsKey = () => `${PERMS_KEY}${fleet.storageSuffix}:${state.info?.bundleId ?? ''}`;   // an extra device keeps its own choices
const savePerms = () => { if (state.info?.bundleId) store.set(permsKey(), state.perms); };
$('perms-reset').addEventListener('click', () => { state.perms = {}; savePerms(); renderPermissions(); pushEnvironment(); });
const autoRelayOff = new URLSearchParams(location.search).get('relay') === '0' || engineQueryParams.get('relay') === '0';
const isFleetInstance = new URLSearchParams(location.search).has('fleet-instance');
let relayOrigin = null, relayVersion = '', relayAutomatic = false, relayUserDisconnected = false, relayProbing = false, lastAutoProbeAt = 0, relayAccess = null;   // relayAccess: the browser's Local Network Access state (local-relay.mjs)
function showClientCertState() {
  const pill = $('dev-client-cert-state'), status = $('dev-client-cert-status');
  if (!pill || !status) return;
  const hosts = parseClientCertHosts(state.settings.network.clientCertHosts);
  const info = clientIdentityStatus({ hosts, auto: state.settings.network.clientCertAuto === true, relayOrigin, entries: state.clientIdentities });
  pill.textContent = info.label;
  pill.dataset.state = info.state;
  status.textContent = info.text;
  status.dataset.state = info.state === 'error' || info.state === 'warn' || info.state === 'ok' ? info.state : '';
}
let simctlBridgeState = { state: 'disconnected', udid: null, name: null };
const configuredRelayOrigin = () => loopbackOrigin($('dev-proxy').value.trim() || DEFAULT_RELAY_ORIGIN);
function renderRelayNote() {
  if (!relayOrigin) return;
  const note = $('dev-proxy-note');
  const base = `APK Lab Relay${relayVersion ? ` ${relayVersion}` : ''} connected${relayAutomatic ? ' (automatic)' : ''}. HTTP/HTTPS requests go through the relay without CORS.`;
  const sim = simctlBridgeState.state === 'connected'
    ? ` xcrun simctl: ${simctlBridgeState.name || 'IOS-LAB'} (${simctlBridgeState.udid}) active.`
    : simctlBridgeState.state === 'replaced'
      ? ' xcrun simctl: another tab took over the simulator.'
      : '';
  note.dataset.state = 'ok';
  note.textContent = base + sim;
}
const relaySimctl = createRelaySimctl({
  getDeviceInfo: () => ({
    name: state.settings.device === 'custom' ? 'Custom device' : deviceById(state.settings.device).name,
    runtime: `iOS ${SYSTEM_VERSION}`,
    systemVersion: SYSTEM_VERSION,
  }),
  runCommand: async (args, uploadedFile) => {
    trace.append(`simctl (relay): ${args.join(' ')}`);
    return runSimctlArgs(args, simctlContext(uploadedFile ? () => uploadedFile : null));
  },
  onState: (next) => {
    const prev = simctlBridgeState.state;
    simctlBridgeState = next;
    renderRelayNote();
    if (next.state === 'connected' && prev !== 'connected') trace.append(`simctl: connected as ${next.name || 'IOS-LAB'} (${next.udid})`);
    else if (next.state === 'replaced' && prev !== 'replaced') trace.append('simctl: another tab took over the simulator');
  },
});
async function connectRelay(origin, { automatic = false } = {}) {
  const button = $('dev-proxy-toggle'), input = $('dev-proxy'), note = $('dev-proxy-note');
  if (!automatic) {
    button.disabled = true;
    input.disabled = true;
    note.textContent = 'Checking the local relay…';
  }
  try {
    const info = await probeLocalRelayInfo(origin, { timeoutMs: automatic ? 600 : 2000 });
    if (automatic && (relayUserDisconnected || relayOrigin)) return false;
    relayOrigin = origin;
    relayVersion = info.version;
    relayAutomatic = automatic;
    input.disabled = true;
    renderRelayNote();
    showClientCertState();
    button.textContent = 'Disconnect relay';
    trace.append(`network: APK Lab Relay${info.version ? ` ${info.version}` : ''} connected${automatic ? ' automatically' : ''} (${origin})`);
    if (!isFleetInstance && info.features.includes('simctl')) relaySimctl.connect(origin);
    pushEnvironment();
    return true;
  } catch (error) {
    if (automatic) return false;
    input.disabled = false;
    note.textContent = `Local relay unavailable (${error.message}). Copy and run the command below in a terminal and try again.`;
    return false;
  } finally { if (!automatic) button.disabled = false; }
}
async function tryAutoConnectRelay({ force = false } = {}) {
  if (autoRelayOff || relayOrigin || relayUserDisconnected || relayProbing || document.activeElement === $('dev-proxy')) return false;
  if (!force && performance.now() - lastAutoProbeAt < 2500) return false;
  const origin = configuredRelayOrigin();
  if (!origin) return false;
  relayProbing = true; lastAutoProbeAt = performance.now();
  try {
    relayAccess ??= await localNetworkAccess().catch(() => 'unsupported');
    if (relayAccess === 'prompt' || relayAccess === 'denied') { showRelayAccessNote(); return false; }   // the browser would ask (or refuses): only the user's "Connect relay" looks
    return await connectRelay(origin, { automatic: true });
  } finally { relayProbing = false; }
}
function showRelayAccessNote() {
  const note = $('dev-proxy-note'); if (relayOrigin || note.dataset.access === relayAccess) return;
  note.dataset.access = relayAccess;
  note.textContent = relayAccess === 'denied'
    ? 'This browser blocks the page from reaching this computer (site settings › Local network access): the local relay cannot be reached.'
    : 'Start the relay with the command below, then click "Connect relay" once (the browser asks once to let this page reach your computer); after that it connects by itself whenever the relay is running.';
}
watchLocalNetworkAccess((access) => {   // allowed or blocked in the browser: look again at once
  relayAccess = access; delete $('dev-proxy-note').dataset.access;
  trace.append(`network: local network access ${access}`);
  tryAutoConnectRelay({ force: true });
});
$('dev-proxy-toggle').addEventListener('click', async () => {
  const button = $('dev-proxy-toggle'), input = $('dev-proxy'), note = $('dev-proxy-note');
  if (relayOrigin) {
    relayUserDisconnected = true;
    relayOrigin = null;
    relaySimctl.disconnect();
    input.disabled = false;
    button.textContent = 'Connect relay';
    delete note.dataset.state;
    note.textContent = 'Relay disconnected.';
    showClientCertState();
    pushEnvironment();
    return;
  }
  relayUserDisconnected = false;
  const origin = configuredRelayOrigin();
  if (!origin) { note.textContent = 'Enter a loopback address for the local relay.'; return; }
  if (await connectRelay(origin)) relayAccess = null;   // the user's gesture let the browser ask: the next automatic look reads the permission again
});
$('dev-proxy').addEventListener('change', () => {
  renderRelayCommand();
  if (relayOrigin) return;
  relayUserDisconnected = false;
  tryAutoConnectRelay({ force: true });
});
function relayCommandText() {
  const port = relayPortFromProxy($('dev-proxy')?.value ?? state.settings?.network?.proxy ?? '');
  const simctl = $('relay-cmd-simctl')?.checked === true;
  const href = document?.baseURI || location.href;
  const origin = location.origin && location.origin !== 'null' ? location.origin : null;
  return relayStartCommand({ scriptUrl: relayScriptUrl(href), origin, port, simctl });
}
function renderRelayCommand() {
  const code = $('relay-cmd-text'); if (!code) return;
  code.textContent = relayCommandText();
}
{
  let relayCopyPending = false, relayCopyTimer = 0;
  renderRelayCommand();
  $('dev-proxy')?.addEventListener('input', () => renderRelayCommand());
  $('relay-cmd-simctl')?.addEventListener('change', () => renderRelayCommand());
  $('relay-copy')?.addEventListener('click', async () => {
    const text = relayCommandText(), button = $('relay-copy'), code = $('relay-cmd-text');
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; } catch { /* no clipboard permission: select the text instead */ }
    if (!copied && code && typeof document?.createRange === 'function') {
      const range = document.createRange(); code.textContent = text; range.selectNodeContents(code);
      const selection = typeof getSelection === 'function' ? getSelection() : null;
      selection?.removeAllRanges?.(); selection?.addRange?.(range);
    }
    relayCopyPending = true;
    clearTimeout(relayCopyTimer);
    button.textContent = copied ? 'Copied' : 'Selected: Ctrl+C';
    relayCopyTimer = setTimeout(() => { button.textContent = 'Copy command'; }, 1800);
  });
  const checkAfterReturn = () => {
    if ((!relayCopyPending && !$('cp-sec-network')?.open) || relayOrigin || relayUserDisconnected) return;
    tryAutoConnectRelay({ force: true }).then((ok) => { if (ok) relayCopyPending = false; }).catch(() => {});
  };
  $('cp-sec-network')?.addEventListener('toggle', () => {
    if ($('cp-sec-network').open) { renderRelayCommand(); tryAutoConnectRelay({ force: true }); }
  });
  document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'visible') checkAfterReturn(); });
  window.addEventListener?.('focus', checkAfterReturn);
}
function environment() {
  const c = deviceConfigFor(state.settings);
  return { appearance: c.appearance, dynamicType: c.dynamicType, locale: c.locale, region: c.region, timeZone: c.timeZone, hour24: c.hour24, reduceMotion: c.reduceMotion, battery: c.battery, network: { ...c.network, relayOrigin, mocks: netRules.rules.mocks, blocks: netRules.rules.blocks }, permissions: state.perms, location: state.settings.location.enabled ? state.settings.location : null };
}
function pushEnvironment() { if (state.running) state.engine.setEnvironment(environment()); }
for (const id of ['dev-dark', 'dev-reduce-motion', 'dev-font', 'dev-locale', 'dev-region', 'dev-tz', 'dev-hour24', 'dev-battery', 'dev-charging', 'dev-network', 'dev-net-condition', 'dev-net-latency', 'dev-net-bandwidth', 'dev-net-loss', 'dev-hosts-all', 'dev-hosts', 'dev-client-cert', 'dev-client-cert-auto', 'loc-enabled', 'loc-lat', 'loc-lon', 'loc-acc']) $(id)?.addEventListener('change', pushEnvironment);

// ------------------------------------------------------------------------------------------------------- device files
const refreshFiles = () => {
  const list = $('files-list'); list.hidden = !state.files.length;
  list.replaceChildren(...state.files.map((f) => { const li = document.createElement('li'); li.textContent = `${f.name} · ${(f.size / 1024).toFixed(1)} KiB`; return li; }));
  $('files-summary').textContent = state.files.length ? `${state.files.length} · ${(state.files.reduce((a, f) => a + f.size, 0) / 1024).toFixed(0)} KiB` : 'none'; $('files-clear').disabled = !state.files.length;
  $('files-note').textContent = state.files.length ? 'These files are kept in this page. The engine does not provide the Photos library or the Files app yet, so the app cannot see them.' : '';
};
$('files-add').addEventListener('click', () => $('files-input').click());
$('files-input').addEventListener('change', () => { state.files.push(...$('files-input').files); $('files-input').value = ''; refreshFiles(); });
$('files-clear').addEventListener('click', () => { state.files = []; refreshFiles(); });
$('clear-app-data').addEventListener('click', async () => { const id = state.info?.bundleId; if (id) await deleteContainer(id); servicesUI.setStored({}); appDataPanel.reset(); if (id) await appDataPanel.refresh(); $('app-data-usage').textContent = 'App data: empty.'; trace.append(`App data of ${id ?? 'the app'} cleared (IndexedDB).`); });
$('clear-caches').addEventListener('click', async () => { let n = 0; try { for (const name of await caches.keys()) if (/^(ios-lab|lab-translation)/.test(name)) { await caches.delete(name); n++; } } catch (e) { $('cache-status').textContent = `Could not clear: ${e.message}`; return; } $('cache-status').textContent = `Cleared ${n} cache${n === 1 ? '' : 's'}: the next run downloads the system image again and translates cold.`; trace.append($('cache-status').textContent); });

// ------------------------------------------------------------------------------------------------------------------ app
function setHomeText() {
  $('ios-home-text').textContent = state.info?.notAnApp ? 'Source-built module loaded (development engine).' : state.info ? (state.info.canRun ? `${state.info.displayName ?? state.info.bundleDir} is installed: tap its icon to open it.` : `${state.info.displayName ?? state.info.bundleDir} cannot be run: see the report.`) : 'Drop an .ipa here to open it';
}
function updateRunButton() {
  const dev = state.settings.engine === 'source-dev';
  $('device-memory').disabled = !state.running; $('device-link').disabled = $('device-open-link').disabled = !state.running;
  void dev; $('home-button').setAttribute('aria-disabled', String(!state.running && !state.engine && $('ios-stop').hidden));
  $('preview-name').textContent = state.info ? (state.info.displayName ?? state.info.bundleDir) : 'App preview';
  fleet.report({ status: state.busy ? 'busy' : state.running ? 'running' : state.failure ? 'error' : 'idle', app: state.info ? (state.info.displayName ?? state.info.bundleDir ?? '') : '' });
}
/** The app's page section "what this app imports that the lab lacks" (collapsed): the totals per library and the first names, from the Worker's analysis before the run (nothing is shown for an app that was not analysed). */
function renderImports() {
  const box = $('imports-missing'), a = state.importAnalysis; box.hidden = !a; if (!a) return;
  box.querySelector('summary .imports-total').textContent = a.skipped ? 'not analysed' : `${a.total} in the app's own images`;
  const body = box.querySelector('.imports-body'); body.replaceChildren();
  if (a.skipped) { const p = document.createElement('p'); p.className = 'cp-note'; p.textContent = `Not analysed before the run: ${a.skipped}.`; body.append(p); return; }
  const p = document.createElement('p'); p.className = 'cp-note'; p.textContent = `Found before the run, without running the app (${a.ms} ms). Strict mode stops at the first one the app uses; tolerant mode answers zero or nil for each. The same list is in Copy diagnostics.`; body.append(p);
  const pre = document.createElement('pre'); pre.className = 'imports-lines'; pre.textContent = importAnalysisLines(a).slice(1).join('\n') || 'None: every import the app\'s own images make is provided.'; body.append(pre);
}
/** "What the lab does not do": the engines' own lists (tools/make-limits.mjs writes runtime/limits.json at sync time), shown once when the person opens it. */
let limitsLoaded = false;
$('lab-limits').addEventListener('toggle', async () => {
  if (!$('lab-limits').open || limitsLoaded) return; limitsLoaded = true; const body = $('lab-limits').querySelector('.limits-body');
  try {
    const data = await (await fetch(new URL('./engines/binary/runtime/limits.json', import.meta.url))).json(); body.replaceChildren();
    const note = document.createElement('p'); note.className = 'cp-note'; note.textContent = 'Generated from the engines\' own lists; each section names where its list is kept. A run reports the ones an app meets (the diagnostics summary).'; body.append(note);
    for (const sec of data.sections) {
      const d = document.createElement('details'), sum = document.createElement('summary'); sum.textContent = `${sec.title} (${sec.rows.length})`; d.append(sum);
      const src = document.createElement('p'); src.className = 'cp-note'; src.textContent = `${sec.note} Source: ${sec.source}.`; d.append(src);
      const ul = document.createElement('ul'); ul.className = 'limits-list'; for (const r of sec.rows) { const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = r.what; li.append(b, document.createTextNode(`: ${r.answer}${r.why ? ` — ${r.why}` : ''}`)); ul.append(li); } d.append(ul); body.append(d);
    }
  } catch (error) { limitsLoaded = false; body.textContent = `The list is not in this build of the page (${error.message}).`; }
});
function showInfo(info, { deferStatic = false } = {}) {
  state.info = info; renderSummary($('app-summary'), info); netRules.setApp(installedApps.installKey(info) ?? '');
  $('summary-badge').textContent = !info ? 'no app' : info.notAnApp ? 'module' : info.canRun ? 'ready' : `${info.refusals.length} refused`;
  const chip = $('app-info');
  if (info && !info.notAnApp) { chip.hidden = false; chip.querySelector('.app-info-text').textContent = `${info.displayName ?? info.bundleDir}${info.shortVersion ? ` ${info.shortVersion}` : ''} · ${info.executable?.chosen ?? '—'}`; } else chip.hidden = true;
  const notice = $('unsupported-notice'), list = $('unsupported-list');
  notice.hidden = !info || !info.refusals?.length; list.replaceChildren(...(info?.refusals ?? []).map((r) => { const li = document.createElement('li'); li.dataset.code = r.code; const b = document.createElement('b'); b.textContent = `${r.title}. `; li.append(b, r.message); return li; }));
  $('unsupported-lead').textContent = info?.refusals?.length ? 'The report names what prevents the attempt. A partial inspection does not prove compatibility.' : '';
  if (info?.bundleId) state.perms = store.get(permsKey()) ?? {}; else state.perms = {};
  renderPermissions(); (info?.bundleId && !fleet.instance ? loadSystem(info.bundleId) : Promise.resolve(null)).then((sys) => servicesUI.setStored(sys?.permissions ?? {})); diagnostics.setApp(info); codePanel.setApp(info, { deferStatic }); layoutPanel.setApp(info);
  $('appdata-open').disabled = !info || !!info.notAnApp; $('clear-app-data').disabled = !info || !!info.notAnApp;
  if (!info || info.notAnApp) {
    appDataPanel.reset();
    $('app-data-usage').textContent = 'App data: open an app to see usage.';
  } else {
    appDataPanel.refresh({ lazy: true });
  }
  setHomeText(); updateRunButton(); renderDiagSummary();
  pluginHost?.packageChanged?.(); pluginsPanel?.refresh?.();
}
$('app-info').addEventListener('click', () => {
  const dl = document.createElement('dl'); dl.className = 'app-summary-grid'; renderSummary(dl, state.info);
  modalHost.open({ title: state.info?.displayName ?? 'App', size: 'medium', content: dl, label: 'Summary' });
});

/** Opening an app (drop, file, folder, a home-screen icon) installs it and launches it at once, as on a phone; `autoRun: false` only reads and summarises it. */
async function openApp(input, options = {}) {
  const openSeq = (state.openSeq = (state.openSeq ?? 0) + 1);
  if (options.autoRun !== false && state.settings.engine !== 'source-dev') {
    beginOpening('read');
    showLaunchScreen({ early: true, input, fromInstalled: options.fromInstalled });   // the splash is on screen at once, before anything is read
  }
  const info = await openAppOnly(input, { ...options, backgroundInstall: options.autoRun !== false, openSeq });
  if (info?.canRun && !info.notAnApp && options.autoRun !== false) {
    if (state.settings.engine !== 'binary') { state.settings.engine = 'binary'; applySettings({ pushToEngine: false }); }
    setOpeningStage('open');
    state.launch = run(options.launchURL); state.launchFresh = true;   // a test's first launch() waits for this run instead of starting another
  } else {
    endOpening(); dropLaunchScreen();
  }
  return info;
}
async function openAppOnly(input, { label = null, ref = null, fromInstalled = null, backgroundInstall = false, openSeq = state.openSeq } = {}) {
  if (state.busy) return;
  engines.binary?.stopWarm?.();
  state.busy = true; updateRunButton(); hideError(); setStatus('Reading the app…');
  if (state.availability) await state.availability.catch(() => {});
  try { await stopEngine({ keepOpening: true }); } catch { /* nothing running */ }
  clearStop();
  try {
    const opened = await analysis.open(input, { skipVisuals: headlessForLoad() }), bundle = opened.bundle, info = opened.info; state.bundle = bundle; state.openInput = input;
    trace.append(`Opened ${bundle.source.name} (${bundle.kind}): ${bundle.name}, ${bundle.entries.size} files${opened.where === 'main thread' ? ' (read on the main thread: the helper Worker is not available)' : ''}`);
    for (const w of info.warnings) trace.append(`warning: ${w}`);
    for (const r of info.refusals) trace.append(`REFUSED ${r.code}: ${r.message}`);
    state.installed = fromInstalled; state.appIcon = fromInstalled?.icon ?? opened.icon?.blob ?? null; state.appIconDark = fromInstalled ? fromInstalled.iconDark ?? null : opened.icon?.dark?.blob ?? null; state.launchStyle = opened.styles ? (state.settings.dark ? opened.styles.dark : opened.styles.light) ?? null : null; state.launchStyles = opened.styles; showInfo(info, { deferStatic: backgroundInstall && info.canRun }); showReference(ref);
    if (!$('boot-overlay').hidden) showLaunchScreen({ fadeIcon: true });   // the splash gets the app's own icon as soon as it is known
    // opening installs it (the bundle as given, kept in IndexedDB) unless it came from the home screen; a refused app is not installed
    if (!fromInstalled && !info.refusals.length && !info.notAnApp) {
      const icon = opened.icon; state.appIcon = icon?.blob ?? null; state.appIconDark = icon?.dark?.blob ?? null;
      const doInstall = async () => {
        try {
          const rec = await installedApps.install(info, input, icon?.blob ?? null, icon?.dark?.blob ?? null);
          if (openSeq === state.openSeq) state.installed = rec;
          trace.append(`${rec.replaced ? 'Reinstalled' : 'Installed'} ${rec.name} (${rec.bundleId}${rec.version ? ` ${rec.version}` : ''}, ${(rec.size / 1048576).toFixed(1)} MiB) in this browser${rec.replaced ? '; its data container is kept' : ''}; icon: ${icon ? `${icon.from}${icon.dark ? `, dark: ${icon.dark.from}` : ''}` : 'none shown (the lab\'s placeholder)'}`);
          for (const why of opened.iconWhy ?? []) trace.append(`icon: ${why}`);
          await refreshInstalled();
        } catch (error) { $('installed-status').textContent = error.message; trace.append(`Install: ${error.message}`); }
      };
      if (backgroundInstall && info.canRun) state.installPending = doInstall();
      else await doInstall();
    } else if (fromInstalled) {
      trace.append(`Opened the installed ${fromInstalled.name} (${fromInstalled.bundleId}, installed ${fromInstalled.installedAt.slice(0, 10)})`);
      // a record kept by an earlier build may lack the icon (or its dark variant) today's reader finds in the bundle: it is updated, and the reasons for none are named
      const icon = opened.icon;
      if (icon && (!fromInstalled.icon || (!!icon.dark !== !!fromInstalled.iconDark))) {
        try { await installedApps.setIcons(fromInstalled.bundleId, icon.blob, icon.dark?.blob ?? null); state.appIcon = icon.blob; state.appIconDark = icon.dark?.blob ?? null; trace.append(`icon updated: ${icon.from}${icon.dark ? `, dark: ${icon.dark.from}` : ''}`); await refreshInstalled(); }
        catch (error) { trace.append(`icon not updated: ${error.message}`); }
      } else if (!icon) for (const why of opened.iconWhy ?? []) trace.append(`icon: ${why}`);
    }
    setStatus(info.canRun ? `Opened ${info.displayName ?? bundle.name}` : `${info.displayName ?? bundle.name} cannot be run · see the report`, info.canRun ? 'ok' : 'error');
    if (!info.canRun) { endOpening(); dropLaunchScreen(); openDiagnostics(); }
    return info;
  } catch (error) {
    state.bundle = null; showInfo(null); endOpening(); dropLaunchScreen();
    const detail = error instanceof BundleError ? error.message : `${error?.name ?? 'Error'}: ${error?.message ?? error}`;
    setStatus('Could not open the file', 'error'); showError('Could not open the file', detail); trace.append(`Could not open the file: ${detail}`);
  } finally { state.busy = false; updateRunButton(); }
}
// ------------------------------------------------------------------------------------------------------- installed apps
const homeScreen = createHomeScreen({ $, onLaunch: (id) => launchInstalled(id), onRemove: (id, withData) => removeInstalled(id, withData), onForceStop: (id) => { if (state.running && installedApps.installKey(state.info) === id) goHome(); else $('installed-status').textContent = `${id} is not running.`; } });
async function refreshInstalled() { try { homeScreen.set(await installedApps.list()); } catch (error) { $('installed-status').textContent = `Installed apps could not be read (${error.message})`; } }
/** A click on an installed app: its bundle is read back from this browser and run. */
async function launchInstalled(bundleId, launchURL) {
  if (state.busy) return;
  let rec; try { rec = await installedApps.get(bundleId); } catch (error) { fail({ message: error.message, phase: 'start', sentence: error.code === 'broken' ? `The stored copy of this app cannot be read: ${error.message}` : `The stored copy of this app could not be opened: ${error.message}` }); return; }
  if (!rec) { await refreshInstalled(); return; }
  if (state.running) await stopEngine();
  state.settings.engine = 'binary'; applySettings({ pushToEngine: false });
  return openApp(rec.input, { fromInstalled: rec, launchURL });   // it launches at once
}
async function removeInstalled(bundleId, withData) {
  if (withData && !confirm(`Remove ${homeScreen.apps.find((a) => a.bundleId === bundleId)?.name ?? bundleId} and its data? Its container (files, UserDefaults, AppStorage) is deleted from this browser and cannot be recovered.`)) return;
  if (state.running && state.info?.bundleId === bundleId) await stopEngine();
  await installedApps.remove(bundleId);
  if (withData) await deleteContainer(bundleId);
  const msg = `Removed ${bundleId}${withData ? ' and its data' : ' (its data is kept: installing it again restores it)'}.`;
  $('installed-status').textContent = msg; trace.append(msg);
  if (state.info && installedApps.installKey(state.info) === bundleId) { state.installed = null; if (withData) { appDataPanel.reset(); appDataPanel.refresh(); } }
  await refreshInstalled();
}
// ------------------------------------------------------------------------------------------------------- launching and home
// Opening session & running clock (like apk-browser-lab): from the moment the app is chosen until its first real frame,
// one clock runs in the status bar (#operation-panel: message, progress bar, elapsed seconds, Cancel) while the device
// screen shows only the app's icon centred (#boot-overlay). Once running, the status bar shows "Running · <seconds>".
const OPENING_MESSAGE = { read: 'Reading the app…', download: 'Downloading system image…', load: 'Mapping libraries…', start: 'Starting app…', open: 'Opening the app…' };
const formatElapsed = (ms) => `${Math.floor(Math.max(0, ms) / 1000)} s`;
function beginOpening(stage = 'read') {
  const panel = $('operation-panel'), msg = $('operation-message'), bar = $('operation-progress'), detail = $('operation-detail');
  if (!state.opening) {
    const startedAt = performance.now();
    state.opening = { startedAt, stage };
    const tick = () => { if (detail && state.opening) detail.textContent = formatElapsed(performance.now() - state.opening.startedAt); };
    clearInterval(state.openingTimer); tick();
    state.openingTimer = setInterval(tick, 1000);
  } else {
    state.opening.stage = stage;
  }
  if (msg) msg.textContent = OPENING_MESSAGE[stage] ?? stage;
  if (bar) bar.removeAttribute('value');
  if (panel) panel.hidden = false;
  return state.opening;
}
function setOpeningStage(stage, { progress = null } = {}) {
  if (!state.opening) beginOpening(stage);
  state.opening.stage = stage;
  const msg = $('operation-message'), bar = $('operation-progress');
  if (msg) msg.textContent = OPENING_MESSAGE[stage] ?? stage;
  if (bar) {
    if (progress !== null && Number.isFinite(progress)) bar.value = Math.max(0, Math.min(1, progress));
    else bar.removeAttribute('value');
  }
}
function endOpening() {
  clearInterval(state.openingTimer); state.openingTimer = null; state.opening = null;
  const panel = $('operation-panel'), bar = $('operation-progress');
  if (panel) panel.hidden = true;
  if (bar) bar.removeAttribute('value');
}
function startRunClock() {
  if (state.runClockTimer) return;
  const startedAt = state.runClockStartedAt ?? performance.now();
  state.runClockStartedAt = startedAt;
  const tick = () => {
    if (state.exited || !state.engine || state.debugPaused || state.stall || state.opening) return;
    setStatus(`Running · ${formatElapsed(performance.now() - startedAt)}`, 'ok');
  };
  tick();
  state.runClockTimer = setInterval(tick, 1000);
}
function stopRunClock() {
  clearInterval(state.runClockTimer); state.runClockTimer = null; state.runClockStartedAt = null;
}
/** Real progress while a large app is read: updates the bottom operation progress bar (and keeps the screen-reader text in sync). */
function showOpenProgress(p) {
  const mib = (n) => (n / 1048576).toFixed(0);
  if (!$('boot-overlay').hidden) {
    const box = $('boot-download'); box.hidden = false;
    if (p.phase === 'read') { $('boot-download-bar').style.width = `${p.total ? Math.min(100, (100 * p.bytes) / p.total) : 0}%`; $('boot-download-text').textContent = `Reading the app: ${mib(p.bytes)} of ${mib(p.total)} MiB`; }
    else if (p.phase === 'analyse') { $('boot-download-bar').style.width = '100%'; $('boot-download-text').textContent = `Reading ${p.files.toLocaleString('en-US')} files: looking at the executable and its libraries…`; }
    else if (p.phase === 'start') { $('boot-download-bar').style.width = '0%'; $('boot-download-text').textContent = p.total ? `Reading the app: 0 of ${mib(p.total)} MiB` : 'Reading the app…'; }
  }
  if (state.opening) {
    if (p.phase === 'read' && p.total > 0) setOpeningStage('read', { progress: p.bytes / p.total });
    else setOpeningStage('read');
  }
}
let launchIconUrl = null, launchIconBlob = null;
/** The launch screen while the app starts: only the app's icon centred (placeholder while reading / without an icon); the first frame fades it out. */
function showLaunchScreen({ early = false, input = null, fromInstalled = null, fadeIcon = false } = {}) {
  const box = $('boot-overlay'), icon = $('launch-icon'), name = early ? (fromInstalled?.name ?? '') : (state.info?.displayName ?? state.info?.bundleDir ?? state.info?.executableName ?? 'App');
  clearTimeout(state.bootTimer); state.bootTimer = null; box.classList.remove('fading');
  if (early) { state.appIcon = fromInstalled?.icon ?? null; state.appIconDark = fromInstalled?.iconDark ?? null; state.launchStyle = null; }
  const shownIcon = state.settings.dark && state.appIconDark ? state.appIconDark : state.appIcon;   // the catalog's own dark variant in dark appearance
  const hadImg = !!icon.querySelector('img');
  if (state.appIcon) {
    if (launchIconBlob !== shownIcon || !hadImg) {
      if (launchIconUrl) { URL.revokeObjectURL(launchIconUrl); launchIconUrl = null; }
      launchIconBlob = shownIcon;
      icon.replaceChildren();
      const img = document.createElement('img'); launchIconUrl = img.src = URL.createObjectURL(shownIcon); img.alt = ''; icon.append(img);
      if (fadeIcon) img.animate?.([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
    }
  } else {
    if (launchIconUrl) { URL.revokeObjectURL(launchIconUrl); launchIconUrl = null; }
    launchIconBlob = null;
    icon.replaceChildren();
    const ph = document.createElement('span'); ph.className = 'sb-placeholder'; ph.textContent = name.trim().charAt(0).toUpperCase() || '?'; icon.append(ph);
  }
  $('launch-name').textContent = name;
  const st = state.launchStyle; box.style.setProperty('--launch-bg', st?.bg ?? ''); box.style.setProperty('--launch-fg', st?.fg ?? ''); if (!st) { box.style.removeProperty('--launch-bg'); box.style.removeProperty('--launch-fg'); }
  box.classList.toggle('dark', !st && state.settings.dark);
  box.classList.toggle('early', early && !state.appIcon);
  $('boot-caption').textContent = early ? 'Reading the app…' : 'Starting…'; $('boot-download').hidden = true; box.hidden = false;
  if (early && input) { const total = Array.isArray(input) ? 0 : input.size; showOpenProgress({ phase: 'start', bytes: 0, total }); }
}
function hideLaunchScreen({ immediate = false } = {}) {
  const box = $('boot-overlay'); if (!box || box.hidden) return;
  clearTimeout(state.bootTimer); state.bootTimer = null;
  if (immediate) { box.hidden = true; box.classList.remove('fading', 'early'); return; }
  box.classList.add('fading');
  state.bootTimer = setTimeout(() => { state.bootTimer = null; box.hidden = true; box.classList.remove('fading', 'early'); }, 350);
}
function dropLaunchScreen() { hideLaunchScreen({ immediate: true }); }
/** Home: leaves the app (its run is stopped, its container is kept) and shows the home screen. */
async function goHome() {
  const wasOpening = !!state.opening;
  if (state.busy && !state.running && !wasOpening) return;
  endOpening(); stopRunClock();
  const was = state.running; if (was) { await Promise.race([state.engine?.lifecycle?.('background', 250, 'home').catch(() => {}), new Promise((r) => setTimeout(r, 600))]); }   // bounded: a Worker that does not answer must not hold Home   // the app leaves the foreground before it is closed, as on a device
  await stopEngine(); clearStop(); dropLaunchScreen();
  if (state.installPending) { await state.installPending.catch(() => {}); state.installPending = null; }
  view.showApp(false);
  setStatus(was ? `Home · ${$('status-text').textContent} (its data is kept)` : 'Home'); if (was) trace.append('Home: the app was closed');
}
$('cancel-operation')?.addEventListener('click', () => goHome());
/** Open again: the same app, from zero (a new run with the current settings). */
async function relaunch() { if (state.settings.engine !== 'source-dev' && !state.info?.canRun) return; $('relaunch-note').hidden = true; await stopEngine(); clearStop(); state.launchFresh = false; state.launch = run(); await state.launch; }
/** For tests and tools: makes sure the open app is started (the run its opening started, or a new one once it ended). */
async function launch() { if (state.launchFresh) { state.launchFresh = false; await state.launch; return; } if (state.running) return; await relaunch(); }
$('home-button').addEventListener('click', () => goHome());
$('relaunch-button').addEventListener('click', () => relaunch());
$('stop-home').addEventListener('click', () => goHome());
$('stop-reopen').addEventListener('click', () => relaunch());
// the home indicator: a click, or a swipe up that starts on it
{
  const bar = $('sysbar-nav'); let start = null;
  bar.addEventListener('pointerdown', (e) => { start = { y: e.clientY }; bar.setPointerCapture?.(e.pointerId); e.preventDefault(); e.stopPropagation(); });
  bar.addEventListener('pointerup', (e) => { if (!start) return; const dy = e.clientY - start.y; start = null; e.stopPropagation(); if (dy <= 4) goHome(); });
  bar.addEventListener('pointercancel', () => { start = null; });
}
// Alt+H goes home (outside a text field); Escape never closes the app
// Esc closes the error screen (its Close), as the Android lab's error window: the app has already stopped, so nothing is closed that still runs
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !$('stop-panel').hidden && !modalHost.count && !e.target?.closest?.('input,textarea,select,[contenteditable]')) { e.preventDefault(); goHome(); } });
document.addEventListener('keydown', (e) => { if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyH') && !e.target?.closest?.('input,textarea,select,[contenteditable]')) { e.preventDefault(); goHome(); } });
function showReference(url) { const ref = $('ios-ref'); ref.hidden = !url; if (url) $('ios-ref-img').src = url; }

// drop zone, pickers, drag and drop (files and folders)
$('app-file').addEventListener('change', () => { const f = $('app-file').files[0]; $('app-file').value = ''; if (f) openApp(f); });
$('app-folder').addEventListener('change', async () => {
  // thousands of files: the list is collected in slices so that no single task holds the page (a long folder import used to stall it for 200 ms)
  const list = $('app-folder').files, total = list.length, files = []; if (total) { beginOpening('read'); showLaunchScreen({ early: true, input: [] }); }
  for (let i = 0; i < total; i++) { const file = list[i]; files.push({ path: file.webkitRelativePath || file.name, file }); if (i % 250 === 249) await new Promise((r) => setTimeout(r, 0)); }
  $('app-folder').value = '';
  if (files.length) openApp(files);
});
$('folder-button').addEventListener('click', () => $('app-folder').click());
async function onDrop(event) {
  event.preventDefault(); $('preview-stage').classList.remove('ios-dragging'); $('drop-zone').classList.remove('dragging');
  const items = [...(event.dataTransfer?.items ?? [])];
  const entry = items.map((i) => i.webkitGetAsEntry?.()).find((e) => e?.isDirectory);
  if (entry) { try { openApp(await filesFromEntry(entry)); } catch (error) { setStatus('Could not read the dropped folder', 'error'); showError('Could not read the dropped folder', error.message); } return; }
  const file = event.dataTransfer?.files?.[0]; if (file) openApp(file);
}
for (const target of [$('drop-zone'), $('preview-stage')]) {
  target.addEventListener('dragover', (e) => { e.preventDefault(); $('preview-stage').classList.add('ios-dragging'); $('drop-zone').classList.add('dragging'); });
  target.addEventListener('dragleave', () => { $('preview-stage').classList.remove('ios-dragging'); $('drop-zone').classList.remove('dragging'); });
  target.addEventListener('drop', onDrop);
}

// ---------------------------------------------------------------------------------------------------------------- engines
let offEvents = []; const imageBitmaps = new Map();
setImageAssets({ variantFor: (id) => (imageBitmaps.has(id) ? { file: id } : null), bitmap: (file) => imageBitmaps.get(file) ?? null });   // the binary engine's decoded Assets.car bitmaps
function recordFrameIcons(frame) {
  for (const c of frame.commands ?? []) {
    if (!c) continue;
    if (c.kind === 'symbolPlaceholder') {
      const info = describeSymbol(c.name);
      recordIconLog(`draw-sym|${c.name}`, `draw symbolPlaceholder "${c.name ?? ''}" (${Math.round(c.w)}x${Math.round(c.h)} pt) -> default Swift/UIKit symbol fallback (${info.fallback ? `generic "${info.key}"` : `mapped "${info.key}"`})`);
    } else if (c.kind === 'image') {
      const has = imageBitmaps.has(c.id);
      recordIconLog(`draw-img|${c.id}|${has ? 1 : 0}`, `draw image "${c.name || `#${c.id}`}" (id=${c.id}, ${Math.round(c.w)}x${Math.round(c.h)} pt, template=${!!c.template}) -> ${has ? 'app asset bitmap' : 'MISSING bitmap (not decoded)'}`);
    } else if (c.kind === 'bitmap') {
      recordIconLog(`draw-bmp|${c.id}`, `draw bitmap "${c.id}" (${Math.round(c.w)}x${Math.round(c.h)} pt) -> UIKit/CG decoded bitmap`);
    }
  }
  for (const u of frame.unsupported ?? []) {
    if (typeof u === 'string' && /^Image\(/.test(u)) recordIconLog(`swui|${u}`, `SwiftUI: ${u}`);
  }
}
function paintMaterializedFrame(frame, { keepHeadlessBadge = false, recount = false } = {}) {
  if (!frame) return;
  decodeFrameInPlace(frame);
  if (!view.setStatusFromFrame(frame) && !state.sbNoted) { state.sbNoted = true; const d = { unsupported: [{ kind: 'ui', name: 'status bar visibility (statusBarHidden) and style (statusBarStyle) are not reported by this engine: the bar is always shown and follows the device appearance' }], tolerated: [] }; state.reports.push(d); diagnostics.report(d); }
  const h = frame._binHash ?? null;
  if (h && h === state.lastPaintedBinHash && view.hasPainted && !keepHeadlessBadge) {
    view.state.lastFrame = frame;
    if (recount) view.state.frames++;
    frame.headless = false;
    return;
  }
  view.paintFrame(frame, { keepHeadlessBadge, recount });
  state.lastPaintedBinHash = h;
  recordFrameIcons(frame);
  frame.headless = false;
  if (!keepHeadlessBadge) { labHighlights?.sync?.(); layoutBoundsOverlay.sync(frame); lbGeomKey = lbKey(); }
}
// Background tabs pause requestAnimationFrame indefinitely; this fallback flushes pending frames so MCP/plugins never observe stale screen state while visible tabs still paint on rAF.
const FRAME_FALLBACK_MS = 250;
let pendingPaintFrame = null, pendingPaintRaf = 0, pendingPaintTimer = 0, pendingPaintOpts = null;
function flushPendingFrame() {
  if (pendingPaintRaf) { cancelAnimationFrame(pendingPaintRaf); pendingPaintRaf = 0; }
  if (pendingPaintTimer) { clearTimeout(pendingPaintTimer); pendingPaintTimer = 0; }
  const f = pendingPaintFrame, opts = pendingPaintOpts;
  pendingPaintFrame = null; pendingPaintOpts = null;
  if (f) paintMaterializedFrame(f, opts);
}
function cancelPendingFrame() {
  if (pendingPaintRaf) { cancelAnimationFrame(pendingPaintRaf); pendingPaintRaf = 0; }
  if (pendingPaintTimer) { clearTimeout(pendingPaintTimer); pendingPaintTimer = 0; }
  pendingPaintFrame = null; pendingPaintOpts = null;
}
const frameWaiters = new Set();
function notifyFrameWaiters() { for (const fn of [...frameWaiters]) { try { fn(); } catch {} } }
function onFrameSignal(fn) { frameWaiters.add(fn); return () => frameWaiters.delete(fn); }

function bindEngine(engine) {
  for (const off of offEvents) off(); offEvents = [];
  state.iconLogs = []; seenIcons.clear();
  const on = (name, fn) => offEvents.push(engine.on(name, fn));
  on('adsState', (st) => {
    state.adsState = st ?? null;
    adsPanel.updateState(state.adsState);
    scheduleDiagSummary();
  });
  on('frame', (frame) => {
    if (!view.hasFrame) { view.showApp(true); hideLaunchScreen({ immediate: !!frame.launchScreen }); }
    // a frame marked "launchScreen": the app's own launch storyboard / UILaunchScreen laid out by UIKit before the application delegate exists: shown in place of the page's splash until the first real frame (the splash stays for apps without one)
    if (frame.launchScreen) { if (!state.launchFrames) { state.launchFrames = 0; trace.append('launch screen: the app\'s own (UIKit laid out its launch storyboard / UILaunchScreen), shown until its first frame'); } state.launchFrames++; state.onLaunchScreen = true; }
    else {
      if (state.onLaunchScreen) { state.onLaunchScreen = false; state.realFrames = 0; trace.append(`launch screen: replaced by the app's first frame after ${state.launchFrames} launch screen frame${state.launchFrames === 1 ? '' : 's'}`); }
      if (!state.realFrames) { endOpening(); startRunClock(); appDataPanel.refresh({ lazy: true }); schedulePostLaunchTrim(); }
      state.realFrames = (state.realFrames ?? 0) + 1; layoutPanel.frameArrived();
      state.guestIdle = {
        frames: state.realFrames,
        inputSeq: Math.max(state.guestIdle?.inputSeq ?? 0, frame.inputSeq ?? 0),
        framedInputSeq: Math.max(state.guestIdle?.framedInputSeq ?? 0, frame.framedInputSeq ?? frame.inputSeq ?? 0),
        animating: typeof frame.nextUpdate === 'number' ? (frame.nextUpdate >= 0 && frame.nextUpdate < 0.25) : (state.guestIdle?.animating ?? false),
        idle: false,
        lifecycle: frame.lifecycle ?? state.guestIdle?.lifecycle ?? null,
      };
    }
    if (frame.headless) {
      view.noteHeadlessFrame(frame);
      state.lastFrame = frame;
      pluginHost?.snapshot?.(frame);
      if (layoutBoundsOverlay.enabled) { layoutBoundsOverlay.sync(frame); lbGeomKey = lbKey(); }
      if (!frame.launchScreen) notifyFrameWaiters();
      return;
    }
    const keepBadge = headlessForLoad() && !recordingRestoresHeadless;
    if (!view.hasPainted) {
      cancelPendingFrame();
      paintMaterializedFrame(frame, { keepHeadlessBadge: keepBadge, recount: true });
    } else {
      pendingPaintFrame = frame;
      pendingPaintOpts = { keepHeadlessBadge: keepBadge, recount: true };
      if (!pendingPaintRaf && !pendingPaintTimer) {
        if (typeof requestAnimationFrame === 'function') {
          pendingPaintRaf = requestAnimationFrame(flushPendingFrame);
          pendingPaintTimer = setTimeout(flushPendingFrame, FRAME_FALLBACK_MS);
        } else {
          flushPendingFrame();
        }
      }
    }
    state.lastFrame = frame;
    pluginHost?.snapshot?.(frame);
    if (!frame.launchScreen) notifyFrameWaiters();
  });
  on('idle', (info) => {
    state.guestIdle = {
      frames: state.realFrames ?? info.frames ?? 0,
      inputSeq: Math.max(state.guestIdle?.inputSeq ?? 0, info.inputSeq ?? 0),
      framedInputSeq: Math.max(state.guestIdle?.framedInputSeq ?? 0, info.framedInputSeq ?? 0),
      animating: !!info.animating,
      idle: true,
      lifecycle: info.lifecycle ?? state.guestIdle?.lifecycle ?? null,
    };
    notifyFrameWaiters();
  });
  on('inflated', (file) => { keptInflated()?.add(file); });   // a file this Run inflated from the app's archive: kept for the next Run of the same app
  on('log', (entry) => { consolePanel.push(entry); pluginHost?.consoleLog?.(entry); });
  on('diagnostics', (d) => { state.reports.push(d); diagnostics.report(d); for (const u of d.unsupported ?? []) trace.append(`unsupported [${u.kind}] ${u.name}${u.where ? ` (${u.where})` : ''}`); });
  on('network', (e) => {
    network.push(e);
    pluginHost?.netlog?.(e);
    const hit = e.mockedBy ? `mocked by "${e.mockedBy}"` : e.blockedBy ? `blocked by you ("${e.blockedBy}")` : null;
    if (hit && !ruleHitsSeen.has(`${e.run}:${hit}`)) { ruleHitsSeen.add(`${e.run}:${hit}`); trace.append(`network: ${e.method} ${e.url} ${hit} (Controls › Network); later hits are counted there and in the diagnostics summary`); }
    if ((hit || e.redirectKey) && e.done) netRules.refreshHits();
  });
  on('mtls', (entries) => { state.clientIdentities = Array.isArray(entries) ? entries : null; showClientCertState(); scheduleDiagSummary(); });
  on('harReplay', (st) => { harReplayPanel.updateStatus(st); });
  on('images', (images) => { codePanel.setLoaded(images); state.swiftLoaded = swiftRuntimeOf(images, state.swiftcore); if (state.swiftLoaded) trace.append(swiftRuntimeLine(state.swiftLoaded, { choice: state.swiftcore?.choice })); scheduleDiagSummary(); });
  on('debug-breakpoints', (list) => { codePanel.setResolvedBreakpoints(list); });
  on('debug-paused', (snap) => {
    state.debugPaused = true;
    codePanel.setPaused(snap);
    toolDock.open('code');
    setStatus(`Paused (${snap.reason}) at ${snap.where}`, 'warn');
    trace.append(`debugger paused (${snap.reason}) on ${snap.main ? 'main thread' : `thread ${snap.tid}`} at ${snap.where}`);
  });
  on('debug-resumed', () => { state.debugPaused = false; codePanel.setResumed(); if (state.runClockTimer && state.runClockStartedAt !== null && !state.opening) setStatus(`Running · ${formatElapsed(performance.now() - state.runClockStartedAt)}`, 'ok'); });
  on('debug-trap-parked', () => { scheduleDiagSummary(); });
  on('hook-calls', ({ calls }) => { pluginHost?.hookCalls?.(calls); });
  on('debug-event', (ev) => { debuggerCtrl?.emitEvent?.(ev); pluginHost?.debugEvent?.(ev); });
  on('net-route', (ev) => {
    netRouteCtrl.handleWorkerEvent(
      ev,
      (req) => new Promise((resolve) => {
        pendingRouteDecisions.set(req.routeReqId, resolve);
        const sent = pluginHost?.notifyOwner?.(req.owner, 'net-route', req);
        if (!sent) { pendingRouteDecisions.delete(req.routeReqId); resolve({ action: 'continue' }); }
      }),
      (ans) => engine.netRouteDecision?.(ans),
    );
  });
  engine.setNetworkRoutes?.(netRouteCtrl.list());
  // run-time pixels for the painter's `bitmap` op: posted (transferred) before the frame that uses them, so the painter has them when the frame arrives; `release` frees them
  on('bitmap', (b) => { view.resourcesChanged(); if (b.release) { bitmapIds.delete(b.id); setBitmapPixels(b.id, null); } else { bitmapIds.add(b.id); setBitmapPixels(b.id, { width: b.width, height: b.height, bytesPerRow: b.bytesPerRow, data: b.data }); } });
  on('memory', (m) => { state.steadyMemory = m; const mib = (n) => `${(n / 1048576).toFixed(1)} MiB`; trace.append(`memory: guest mapped ${mib(m.first.mapped)} and guest heap ${mib(m.first.heapLive)} at the first frame; ${mib(m.steady.mapped)} and ${mib(m.steady.heapLive)} ${(m.afterMs / 1000).toFixed(1)} s later (the browser's own footprint is larger and not readable by a page)`); scheduleDiagSummary(); });
  on('container', () => { appDataPanel.refresh({ lazy: true }); });
  // a font the app registered at run time: the same bytes the Worker measures with, as a web font of the document under the same lab family, so the painter draws its glyphs;
  // a font the page cannot load is said in the trace and its text is drawn with the system text style (the Worker's measurement then differs: said too)
  on('font', (f) => {
    state.lastPaintedBinHash = null;
    view.resourcesChanged();
    if (f.op === 'unregister') { for (const face of pageFonts.get(f.names[0]) ?? []) document.fonts.delete(face); pageFonts.delete(f.names[0]); unregisterFontAlias(f.names); return; }
    try {
      const face = new FontFace(f.family, f.bytes, { weight: '1 1000', style: 'normal' });
      if (face.status === 'error') throw new Error('the browser refused the font data');
      document.fonts.add(face); pageFonts.set(f.names[0], [face]); registerFontAlias(f.names, f.family, perEmMetrics(f.desc));
      face.load().then(
        () => { view.resourcesChanged(); if (state.lastFrame && !state.lastFrame.headless && view.hasPainted) view.paintFrame(state.lastFrame, { recount: false }); },
        (e) => { trace.append(`font ${f.names[0]}: the page could not load it for drawing (${e?.message ?? e}): its text is drawn with the system text style, measured with the font`); unregisterFontAlias(f.names); registerFontAlias(f.names, null, perEmMetrics(f.desc)); }
      );
    } catch (e) { trace.append(`font ${f.names[0]}: the page could not load it for drawing (${e?.message ?? e}): its text is drawn with the system text style, measured with the font`); registerFontAlias(f.names, null, perEmMetrics(f.desc)); }
  });
  on('imagebitmap', (b) => { state.lastPaintedBinHash = null; view.resourcesChanged(); const prev = imageBitmaps.get(b.id); if (prev && 'width' in prev) { prev.width = 0; prev.height = 0; } const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(b.rgba.buffer, b.rgba.byteOffset, b.rgba.byteLength), b.width, b.height), 0, 0); imageBitmaps.set(b.id, c); });
  on('thrown', (t) => { state.thrown = t; scheduleDiagSummary(); });   // the errors the app threw, caught or not (worker.mjs, macho/thrown-errors.js): the recorder's snapshot
  on('trace', (line) => { trace.append(line); if (line.startsWith('[icon] ')) recordIconLog(`trace|${line}`, line.slice(7), { emitTrace: false }); if (/stored data:|app data storage is unavailable|build check:/.test(line)) scheduleDiagSummary(); });
  on('download', (d) => {   // the system image's download: bytes as transferred (compressed where the site serves compressed files)
    const box = $('boot-download'), mibs = (n) => (n / 1048576).toFixed(1);
    if (d.finished) { box.hidden = true; if (state.opening) setOpeningStage('open'); if (d.transferBytes || d.cacheBytes) trace.append(`system image ready: ${mibs(d.transferBytes)} MiB downloaded, ${mibs(d.cacheBytes)} MiB from this browser's cache`); return; }
    box.hidden = false; $('boot-download-bar').style.width = `${d.total ? Math.min(100, (100 * d.received) / d.total) : 0}%`;
    $('boot-download-text').textContent = `Downloading the system image: ${mibs(d.received)} of ${mibs(d.total)} MiB · ${d.done} of ${d.files} files`;
    if (state.opening) setOpeningStage('download', { progress: d.total > 0 ? d.received / d.total : null });
  });
  on('state', (s) => {
    if (!$('boot-overlay').hidden && s.text) $('boot-caption').textContent = s.text;   // kept in the sr-only caption for screen readers
    if (state.opening && s.text) {
      const t = s.text;
      if (/Downloading/i.test(t)) setOpeningStage('download');
      else if (/manifest|mapping|loading|dependenc|dyld/i.test(t)) setOpeningStage('load');
      else if (/App\.main|UIApplicationMain|Starting|running/i.test(t)) setOpeningStage('start');
    }
    if (state.opening || state.runClockTimer) return;
    setStatus(s.text ?? s.state, s.state === 'running' ? 'ok' : '');
  });
  on('textinput', (m) => handleTextInput(m));
  on('webview', (m) => { webViews.handle(m); scheduleDiagSummary(); });
  on('openurl', (m) => showOpenRequest(m.url));
  // the app asked for another interface orientation (UIWindowScene requestGeometryUpdate, or a launch in an orientation it does not support): the page
  // rotates its device as the iOS Simulator rotates the screen, and the worker tells the app (a 'screen' event with the orientation it asked for)
  on('orientation-request', (d) => {
    const want = d?.raw === 3 || d?.raw === 4 ? 'landscape' : 'portrait';
    trace.append(`device: the app asked for ${d?.orientation ?? `orientation ${d?.raw}`}${state.settings.orientation === want ? ' (the device is already there)' : `: rotating the device to ${want}`}`);
    if (state.settings.orientation === want) return;
    state.settings = sanitizeSettings({ ...state.settings, orientation: want }); applySettings();
  });
  on('permission-prompt', (m) => servicesUI.prompt(m));
  on('permissions', (s) => servicesUI.setStored(s));
  on('notification', (n) => servicesUI.notification(n));
  on('webauth', (m) => webAuth.request(m.id, m));
  on('importAnalysis', (m) => { state.importAnalysis = m; renderImports(); scheduleDiagSummary(); if (!m.skipped) trace.append(`what the app imports that the lab lacks: ${m.total} in the app's own images (${m.ms} ms, before the run): see Controls › App › Summary`); });
  on('services', (e) => {   // the device services' events: traced; the services' own reports are listed with the network log
    servicesUI.event(e); const { kind, ...detail } = e;
    if (/^sysframeworks:/.test(kind)) { (state.sysfwEvents ??= []).push({ kind: kind.slice(14), ...detail }); trace.append(`system frameworks ${kind.slice(14)}: ${JSON.stringify(detail).slice(0, 240)}`); scheduleDiagSummary(); return; }
    if (/^permission-|^notification-|^state-/.test(kind)) trace.append(`services ${kind}: ${JSON.stringify(detail).slice(0, 240)}`);
    else if (/^keychain:/.test(kind)) trace.append(`security ${kind.slice(9)}: ${JSON.stringify(detail)}`);
    else { trace.append(`services report ${kind}: ${JSON.stringify(detail).slice(0, 240)}`); network.push({ id: `svc-${++svcReports}`, method: 'SERVICE', url: `services://${kind}`, status: null, done: true, run: state.runNumber ?? 0, note: JSON.stringify(detail).slice(0, 300), ...(kind === 'unsupported' || kind === 'terminated' ? { error: detail.text ?? kind } : {}) }); }
    scheduleDiagSummary();
  });
  on('share', (m) => shares.request(m.id, m));
  on('report', (r) => {
    if (r.adsState) { state.adsState = r.adsState; adsPanel.updateState(r.adsState); }
    if (Array.isArray(r.clientIdentities) && r.clientIdentities.length) { state.clientIdentities = r.clientIdentities; showClientCertState(); }
    state.lastReport = r; scheduleDiagSummary({ immediate: true });
    const mem = r.memory, mib = (n) => `${(n / 1048576).toFixed(0)} MiB`;
    const tc = r.tcache, mt = r.multithreading;
    const mtText = mt ? ` Multithreading: compiler Workers ${mt.compilerWorkers ? `${mt.compilerWorkers.workers} (${mt.compilerWorkers.completed} jobs${mt.translateOnWorkers?.why ? `, ${mt.translateOnWorkers.why}` : ''})` : `off${mt.translateOnWorkers?.why ? ` (${mt.translateOnWorkers.why})` : ''}`}; parallel guest threads ${mt.parallelThreads ? `${mt.parallelThreads.workers} (${mt.parallelThreads.completed} slices, ${mt.parallelThreads.instructions} insns)` : 'off'}.` : '';
    const cgText = r.cgRaster ? ` CoreGraphics rasterizer: ${r.cgRaster.on ? 'native WebAssembly' : 'the arm64 code'} (${r.cgRaster.why}).` : '';
    $('engine-report').textContent = `SwiftUI: ${r.swiftuiConfig ?? '—'}. Translation cache: ${tc ? (tc.enabled ? (tc.warm ? `warm (${tc.regionsImported} regions imported)` : 'cold') : 'off') : '—'}. Tier: ${r.tier ?? 'not started'}${r.tierReason ? ` (${r.tierReason})` : ''}${r.counters ? ` · ${r.counters.regions} regions translated, ${r.counters.executed} instructions run translated` : ''}.${mtText}${cgText} Stop: ${r.stopPath}. ${mem ? `Guest memory: ${mem.kind}, ${mib(mem.sizeBytes)} grown, ${mib(mem.mappedBytes)} mapped by the guest${mem.touchedBytes === null ? '' : `, ${mib(mem.touchedBytes)} touched`}, ${mib(mem.reservedBytes)} reserved.` : ''} System image: ${r.stats.networkFiles} files fetched (${mib(r.stats.networkBytes)}), ${r.stats.cacheFiles} from the cache (${mib(r.stats.cacheBytes)}).`;
    for (const line of r.text.split('\n')) trace.append(`report: ${line}`);
  });
  on('exit', (e) => {
    clearInterval(state.stallWatch); state.stallWatch = null;
    if (e.terminated) for (const line of stallLines(e.stall)) trace.append(line);   // the Worker was terminated: what its last heartbeat said
    state.lastExit = e; scheduleDiagSummary({ immediate: true }); if (e.reason !== 'stopped') trace.append(`diagnostics summary updated (Execution log › Summary)`);
    state.running = false; state.exited = true; state.debugPaused = false; state.lastFrame = null; view.setHeadlessBadge(false); restoreHeadlessAfterRecording({ skipWorker: true }); codePanel.setRunning(false); layoutPanel.setRunning(false); updateRunButton(); endOpening(); stopRunClock(); dropLaunchScreen(); appDataPanel.refresh({ lazy: true });
    notifyFrameWaiters();
    pluginHost?.vmChanged?.(); labHighlights?.sync?.(); updateAppModifiedBadge();
    const bad = e.reason === 'crash' || e.reason === 'error';
    const stats = e.steps !== undefined ? ` · ${e.steps.toLocaleString('en-US')} instructions · ${Math.round(e.wallMs)} ms` : '';
    setStatus(bad ? `The app stopped: ${e.message ?? e.reason}` : e.reason === 'stopped' ? `Stopped${stats}` : `The app exited${e.code !== undefined ? ` with status ${e.code}` : ''}${stats}`, bad ? 'error' : '');
    trace.append(`exit: ${e.reason}${e.message ? ` — ${e.message}` : ''}`);
    trace.append(rendererStatsLine(view.renderer));
    // no frame ever came: the device view says what happened, by name (never a made-up screen)
    const named = /unresolved symbol (\S+) from (\S+)/.exec(e.message ?? '');
    if (bad && state.settings.engine === 'binary') fail({ message: e.message ?? e.reason, phase: e.phase, kind: e.kind ?? (e.reason === 'crash' ? 'crash' : undefined), where: e.where, stack: e.jsStack, image: e.image, step: e.step });
    else if (e.reason !== 'stopped' && state.settings.engine === 'binary') showStop(view.hasFrame ? 'The app exited' : 'The program exited', `exit status ${e.code ?? '?'}${stats}${view.hasFrame ? '\n\nThe app ended its process (as when it calls exit()).' : '\n\nIt is a program without a screen; its output is in the Console.'}`, { message: view.hasFrame ? 'The app ended its process (as when it calls exit()).' : 'It is a program without a screen; its output is in the Console.' });
  });
}
// The text field the guest asks the embedder for (swiftui_host_text_input_focus): a real DOM input over the field, its text transparent (the canvas draws the field), so that the keyboard,
// IME, paste and selection go to the browser; what it holds goes back to the guest as textInput events (same wiring as the source route's index.html).
// The guest sends the focus again for the field that has it whenever what the input shows must change (UIKit: the text set while editing, as when a secure field that began
// editing with text replaces it with the first key typed; SwiftUI: the focused field's frame moved): the same element is kept and updated in place. Replacing it would lose the
// keyboard focus, and Chrome fires `blur` on a focused element that is removed, which would tell the guest the person left the field. An input the page itself drops (the guest's
// blur, or its focus moved to another field) is detached first, so its removal is never reported as the person's blur.
let textEl = null;
const dropTextInput = () => { const el = textEl; textEl = null; el?.remove(); };
const placeTextInput = (el, { id, rect, options }) => {
  el.dataset.field = String(id); if (!options.multiline) el.type = options.secure ? 'password' : 'text';
  el.inputMode = { numberPad: 'numeric', asciiCapableNumberPad: 'numeric', decimalPad: 'decimal', phonePad: 'tel', emailAddress: 'email', URL: 'url', webSearch: 'search' }[options.keyboardType] ?? 'text';
  el.enterKeyHint = { done: 'done', go: 'go', send: 'send', search: 'search', next: 'next', return: 'enter' }[options.submitLabel] ?? 'enter';
  Object.assign(el.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
};
function handleTextInput(m) {
  if (m.op === 'blur') { if (textEl && (m.id === undefined || textEl.dataset.field === String(m.id))) dropTextInput(); return; }
  if (textEl && textEl.dataset.field === String(m.id) && textEl.tagName === (m.options.multiline ? 'TEXTAREA' : 'INPUT')) {   // the field that has the input: updated in place
    const el = textEl; placeTextInput(el, m);
    if (el.value !== m.text) { el.value = m.text; el.setSelectionRange?.(m.text.length, m.text.length); }   // the text the guest set; the caret at its end, as UIKit's setText: does
    if (document.activeElement !== el) el.focus();
    return;
  }
  dropTextInput();
  const { id, options, text } = m, el = document.createElement(options.multiline ? 'textarea' : 'input');
  el.id = 'ios-text-input'; el.autocomplete = 'off';
  Object.assign(el.style, { position: 'absolute', margin: '0', padding: '0', border: '0', outline: 'none', background: 'transparent', color: 'transparent', caretColor: 'transparent', font: '17px system-ui', resize: 'none', overflow: 'hidden' });
  placeTextInput(el, m);
  el.value = text;
  const send = () => state.engine?.textInput({ id, input: 'text', text: el.value, selectionStart: el.selectionStart ?? el.value.length, selectionEnd: el.selectionEnd ?? el.value.length });
  el.addEventListener('input', send); el.addEventListener('select', send);
  el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !options.multiline) { e.preventDefault(); state.engine?.textInput({ id, input: 'submit' }); } });
  el.addEventListener('blur', () => { if (textEl !== el) return; textEl = null; el.remove(); state.engine?.textInput({ id, input: 'blur' }); });
  $('ios-content').append(el); textEl = el; el.focus();
}
// ---------------------------------------------------------------------------------------------------------- failures
// Every failure (download, load, an engine internal error, an unresolved symbol in strict mode, an app exception, a Worker that died or never answered) ends on the device screen as ONE error screen:
// what failed in one sentence, the phase, the technical detail, "Copy diagnostics" (the full summary, complete enough to send as it is) and a way to the full diagnostics. The summary is built from what the
// PAGE knows (the bundle's analysis, the settings, the execution log's tail), so it is complete even when the Worker never produced a report.
const PHASES = { download: 'download (the system image or the app files)', start: 'start (the engine starting)', load: 'load (mapping and linking the app\'s images)', initializers: 'start-up (the app\'s initializers)', run: 'run (the app running)', engine: 'engine (the Worker itself)' };
function phaseOf(raw, message = '') {
  if (raw && PHASES[raw]) return raw;
  if (/failed to fetch|download|HTTP [45]\d\d|system image .*(could not|not found)|manifest/i.test(message)) return 'download';
  if (/loading images|dyld|unresolved symbol .* called|library .* not found/i.test(`${raw} ${message}`) && !/App\.main|first frame/.test(raw ?? '')) return /initializers/.test(raw ?? '') ? 'initializers' : 'load';
  if (/initializers/.test(raw ?? '')) return 'initializers';
  if (/Worker (died|failed|error)|engine Worker|sent nothing|did not answer/i.test(message)) return 'engine';
  return raw ? 'run' : 'start';
}
function sentenceOf({ message = '', kind, phase }) {
  if (kind === 'skew' || kind === 'host-entry') return 'This tab has an older copy of part of the lab, so the app could not start. Reload the page to get the current one.';
  const dataRead = /the address is the unresolved symbol (\S+) from (\S+)/.exec(message);   // a segmentation fault on a data import nobody provides (both modes: there is no neutral value to read)
  if (dataRead) return `The app read ${dataRead[1]} from ${dataRead[2]}, a data symbol the lab does not provide, so it crashed (tolerant mode cannot help with data).`;
  const named = /unresolved symbol (\S+) from (.+?) called at/.exec(message);
  if (named) return `The app called ${named[1]} (from ${named[2] === 'flat namespace' ? 'no named library: a flat-namespace import' : named[2]}), which the lab does not provide, so strict mode stopped it where it was first used.`;
  if (/is not implemented|not implemented;/.test(message) && /instruction/.test(message)) return `The app reached an instruction the engine does not run: ${message.split(/ is not implemented/)[0].replace(/^ARM64 interpreter: /, '').slice(0, 160)}.`;
  if (/segmentation fault|runaway|SIGABRT|abort\(/.test(message) || kind === 'crash') return 'The app crashed while it was running.';
  if (/library .* not found|missing (system )?library|could not be (loaded|fetched)/i.test(message)) return 'A library the app links is missing, so the app could not be loaded.';
  if (/injected internal error|internal error/i.test(message)) return 'The engine hit an internal error and could not run the app.';
  if (/Worker (died|failed|error)|engine Worker|sent nothing|did not answer/i.test(message)) return 'The engine stopped answering, so the app could not run.';
  if (phase === 'download') return 'Downloading what the app needs to start failed.';
  if (/injected internal error|internal/i.test(message) || phase === 'start') return 'The engine hit an internal error and could not run the app.';
  { const first = message.split('\n')[0]; return `The app stopped${message ? `: ${first.length > 140 ? `${first.slice(0, 140).replace(/\s+\S*$/, '')} …` : first.replace(/\.$/, '')}` : ''}.`; }
}
/** Shows the error screen on the device and records the failure for the diagnostics summary. */
function fail({ message, phase: rawPhase, kind, where, stack, image, sentence, step }) {
  const phase = phaseOf(rawPhase, message), failure = { sentence: sentence ?? sentenceOf({ message, kind, phase }), phase: PHASES[phase] ?? phase, kind, where, stack, image, step, detail: message };
  state.failure = failure; trace.append(`FAILED (${failure.phase}): ${failure.sentence}${message ? ` — ${String(message).split('\n')[0].slice(0, 200)}` : ''}`);
  endOpening(); stopRunClock(); dropLaunchScreen(); clearTimeout(state.watchdog);
  const named = /unresolved symbol (\S+) from (\S+)/.exec(message ?? '');
  showStop(/^(run|initializers)$/.test(phase) || kind === 'crash' ? 'The app stopped' : 'Could not run', `Phase: ${failure.phase}\n\n${named ? `symbol  ${named[1]}\nlibrary ${named[2]}\n\n` : ''}${shortUrls(message ?? '')}${where ? `\n\nat ${shortUrls(where)}` : ''}${stack ? `\n\n${shortUrls(String(stack).split('\n').slice(0, 8).join('\n'))}` : ''}${isDataStop({ kind, message }) ? '\n\nA missing DATA symbol: tolerant mode cannot help with data imports (there is no neutral value to read); the library that defines it is what is missing.' : ''}`, { message: failure.sentence, failure: true });
  $('stop-copy').hidden = false; $('stop-copy-anon').hidden = false; $('stop-diagnostics').hidden = false; $('ios-stop').dataset.failure = '1';
  $('stop-reload').hidden = !(kind === 'skew' || kind === 'host-entry');
  loadImageFiles().then(() => renderDiagSummary());
  renderDiagSummary();
}
/** The files of the system image (its manifest, the lab's own, same origin): to say which system libraries the app links the lab has or lacks. */
async function loadImageFiles() {
  if (state.imageFiles) return; try { const m = await (await fetch(new URL(`./engines/binary/runtime/system-image/${systemImageManifestName()}`, import.meta.url))).json(); state.imageFiles = new Set(Object.keys(m.files ?? {})); } catch { /* the summary then says "system" without has / lacks */ }
}
$('stop-copy').addEventListener('click', async (event) => {
  const button = event.currentTarget; renderDiagSummary(); const text = state.diagText ?? '';
  try { await navigator.clipboard.writeText(text); button.textContent = 'Diagnostics copied'; }
  catch { openDiagnostics(); selectDiagText(); button.textContent = 'Selected: copy with Cmd+C'; }
  setTimeout(() => { button.textContent = 'Copy diagnostics'; }, 2500);
});
$('stop-diagnostics').addEventListener('click', () => openDiagnostics());
$('stop-reload').addEventListener('click', () => location.reload());
$('device-memory').addEventListener('click', async () => { if (!state.running) return; const r = await state.engine?.memoryWarning?.().catch(() => null); $('status-text').textContent = r?.delivered ? 'Memory warning sent to the app' : 'Memory warning: the app does not take device events yet (see the trace)'; });
/** A deep link for the running app (Open link): the engine delivers it where the app's main loop takes it and says by name where it does not. */
async function openLink(url) {
  if (!state.running || !String(url ?? '').trim()) return { delivered: false, reason: 'no app is running or no link' };
  const r = await state.engine?.openURL?.(String(url).trim()).catch((e) => ({ delivered: false, reason: e.message })) ?? { delivered: false, reason: 'this engine takes no links' };
  $('status-text').textContent = r.delivered ? `Sent ${String(url).trim()} to the app` : `Link not delivered: ${r.reason ?? 'the app does not take links'} (see the trace)`; return r;
}
$('device-link-form').addEventListener('submit', (event) => { event.preventDefault(); openLink($('device-link').value); });
// Post-launch & hidden-tab memoryTrim pipeline (adapted from apk-web 8c66ea157): releases transient GPU/CPU/Worker caches without touching live guest RAM.
let postLaunchTrimTimer = null;
function runMemoryTrim({ aggressive = false } = {}) {
  view.trim?.({ aggressive });
  layoutPanel.trim?.();
  if (aggressive && !state.running) state.inflatedKept = null;
  (state.engine ?? engines.binary)?.memoryTrim?.({ aggressive }).catch?.(() => {});
}
function schedulePostLaunchTrim(delay = 1500) {
  if (postLaunchTrimTimer !== null) clearTimeout(postLaunchTrimTimer);
  postLaunchTrimTimer = setTimeout(() => {
    postLaunchTrimTimer = null;
    if (state.running) runMemoryTrim({ aggressive: false });
  }, delay);
}
// the tab's visibility is the app's foreground/background (a tab behind another, a minimised window): sent once per change, only while an app runs
let hiddenSent = false;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    runMemoryTrim({ aggressive: true });
    if (state.running && state.engine?.lifecycle) { hiddenSent = true; state.engine.lifecycle('background', 0, 'visibility').catch(() => {}); }
  } else {
    if (hiddenSent && state.running && state.engine?.lifecycle) { hiddenSent = false; state.engine.lifecycle('foreground', 0, 'visibility').catch(() => {}); }
  }
});
$('stop-copy-anon').addEventListener('click', async (event) => { const button = event.currentTarget; renderDiagSummary(); try { await navigator.clipboard.writeText(withoutIdentity(state.diagText ?? '', state.info, bundleImageNames({ report: state.lastReport, importAnalysis: state.importAnalysis, info: state.info }))); button.textContent = 'Copied without the identity'; } catch { openDiagnostics(); button.textContent = 'Use Copy without the app\'s identity in the summary'; } setTimeout(() => { button.textContent = 'Copy without the app\'s identity'; }, 2500); });
/** The error screen over the preview (the Android lab's error window): a headline, one sentence, the technical details (collapsed for a failure), and the ways on.
 *  An exit that is not a failure uses the same screen with a neutral mark and its details open. The device behind shows the home screen with the app's icon. */
function showStop(title, detail, { message = '', failure = false } = {}) {
  $('stop-title').textContent = title; $('stop-message').textContent = message; $('stop-message').hidden = !message;
  $('ios-stop').textContent = detail; $('ios-stop').hidden = false; $('stop-details').open = !failure; $('ios-stop-actions').hidden = false;
  $('stop-icon').textContent = failure ? '!' : 'i'; $('stop-panel').dataset.kind = failure ? 'failure' : 'exit'; $('stop-panel').hidden = false;
  $('stop-reopen').hidden = !state.info?.canRun; view.showApp(false); setHomeText(); homeScreen.sync(); hideError();
}
function clearStop() { $('stop-reload').hidden = true; $('stop-copy-anon').hidden = true; $('stop-copy').hidden = true; $('stop-diagnostics').hidden = true; delete $('ios-stop').dataset.failure; $('ios-stop').hidden = true; $('ios-stop').textContent = ''; $('ios-stop-actions').hidden = true; $('stop-panel').hidden = true; $('stop-title').textContent = ''; $('stop-message').textContent = ''; setHomeText(); homeScreen.sync(); }
/**
 * The freeze notice: while an app runs, a binary engine Worker whose message loop posted no heartbeat for state.stallMs (10 s) is said in the status line and the
 * trace with its last snapshot ("engine not answering since ..."), before anyone presses Stop; once its loop answers again, that is said too. Only after the
 * Worker sent a first heartbeat (an older Worker sends none: nothing is said).
 */
function watchStall(engine) {
  clearInterval(state.stallWatch); let noticed = null;
  state.stallWatch = setInterval(() => {
    if (state.engine !== engine || !engine.worker) { clearInterval(state.stallWatch); state.stallWatch = null; return; }
    const stall = engine.stallOf(); if (!stall?.beat) return;
    if (stall.loopSilentMs >= (state.stallMs ?? 10000)) {
      if (noticed && performance.now() - noticed < 30000) return;   // repeated every 30 s while it lasts, with the newer snapshot
      noticed = performance.now(); state.stall = stall;
      trace.append(`engine not answering: ${stallSentence(stall)}`); for (const line of stallLines(stall)) trace.append(line);
      setStatus(`The engine is not answering (${Math.round(stall.loopSilentMs / 1000)} s)${stall.beatSilentMs !== null && stall.beatSilentMs < 3000 ? ': busy in a synchronous path' : ''}; Stop will end it. See the execution log.`, 'error');
    } else if (noticed) { trace.append(`engine answering again after ${Math.round((performance.now() - noticed) / 1000 + (state.stallMs ?? 10000) / 1000)} s without an answer`); noticed = null; state.stall = null; }
  }, 2000);
}
async function stopEngine({ keepOpening = false } = {}) {
  stopRunClock();
  if (postLaunchTrimTimer !== null) { clearTimeout(postLaunchTrimTimer); postLaunchTrimTimer = null; }
  if (!keepOpening) endOpening();
  if (!state.engine) return;
  const engine = state.engine; state.running = false; state.debugPaused = false; state.guestIdle = null; codePanel.setRunning(false); layoutPanel.setRunning(false);
  try { await engine.stop({ keep: engine === engines.binary && keepWorkerOn() }); } catch { /* already gone */ }   // events of the final report arrive before the answer: handlers stay bound until then
  cancelPendingFrame(); state.lastPaintedBinHash = null;
  state.engine = null; state.lastFrame = null; for (const off of offEvents) off(); offEvents = []; textEl?.remove(); textEl = null; webViews.clear(); shares.clear(); servicesUI.clear(); freeBitmaps(); freeFonts(); for (const b of document.querySelectorAll('.open-url-request')) b.remove();
  renderFrameInFlight = null; restoreHeadlessAfterRecording({ skipWorker: true });
  $('ios-devmark')?.remove(); view.clearCanvas(); view.showApp(false); updateRunButton(); notifyFrameWaiters();
  pluginHost?.vmChanged?.(); labHighlights?.sync?.();
}

/** Run: starts the selected engine. The binary engine says what is missing instead of pretending; the development engine is marked everywhere as not being the app. */
async function run(launchURL) {
  if (state.running || state.busy) return;
  const relayJob = !relayOrigin && !relayUserDisconnected ? tryAutoConnectRelay({ force: true }) : null;
  void relayJob;
  cancelPendingFrame(); state.lastPaintedBinHash = null;
  hideError(); stopRunClock(); state.runSeq = (state.runSeq ?? 0) + 1; state.guestIdle = { frames: 0, inputSeq: 0, animating: false, idle: false, lifecycle: null }; lastHeadlessApplied = headlessForLoad(); state.runClockStartedAt = performance.now(); state.failure = null; state.watchdogFired = false; state.debugPaused = false; freeBitmaps(); freeFonts(); state.reports = []; state.thrown = null; state.sysfwEvents = []; state.importAnalysis = null; state.adsState = null; state.clientIdentities = null; showClientCertState(); adsPanel.updateState(null); renderImports(); webAuth.reset(); state.launchFrames = 0; state.onLaunchScreen = false; state.realFrames = 0; state.swiftLoaded = null; state.steadyMemory = null; servicesUI.clear(); webViews.clear(); shares.reset(); state.sbNoted = false; view.resetStatus(); state.exited = false; state.lastReport = null; state.lastExit = null; trace.append(`Run: engine mode ${state.settings.tolerate === 'report' ? 'tolerant' : 'strict'}`); trace.append(rendererLine(view.renderer)); if (lastHeadlessApplied) trace.append('Headless rendering (on-demand) enabled'); diagnostics.setApp(state.info); consolePanel.clear(); clearStop(); codePanel.setLoaded(null); codePanel.setRunning(false, { deferStatic: true });
  $('engine-report').textContent = 'Which tier ran, how the stop works and what the browser committed are reported here after Run.';
  const choice = state.settings.engine, engine = engines[choice];
  diagnostics.setEngine(engine.label);
  state.busy = true; updateRunButton();
  if (choice !== 'source-dev') beginOpening('open'); else setStatus(`Starting the ${engine.label}…`);
  try {
    if (choice === 'binary' && (state.pageBuild ?? state.build?.revision)) state.buildInfoAsked = askBuildInfo();   // verifyBuild's read of the served build, asked now so its round trip overlaps the availability check
    // a versioned page (a published build) whose load-time check found the engine whole takes that answer: the Run's build check (verifyBuild, build-info.json
    // asked fresh) stops by name if the site now serves another build, and the same build serves the same files; this saves the two round trips of asking again
    // (engines/manifest.json, then its HEAD requests). On an unversioned local page reuse the recent load-time check within 60 s unless ?engine-query=availcache=0.
    const freshAvail = state.availableAtLoad?.ok && engine.manifestEntry?.worker && runQuery().get('availcache') !== '0' && (state.pageBuild || (performance.now() - (state.availableAtLoadAt ?? 0) < 60000));
    const atLoad = choice === 'binary' && freshAvail ? state.availableAtLoad : null;
    const avail = atLoad ?? await engine.available();
    if (atLoad) trace.append(`Run: the engine's availability as checked at page load (${state.pageBuild ? `build ${state.pageBuild}, checked again by build id` : 'local'})`);
    if (!avail.ok) throw new EngineUnavailable(engine.label, avail.missing, avail.unreachable);
    const keep = choice === 'binary' && keepWorkerOn(); state.engineWorker = null; if (!keep) engine.dropKept?.();
    if (choice === 'binary' && (!engine.worker || keep || engine.prewarmed)) { await state.tabs; const q = new URLSearchParams(new URLSearchParams(location.search).get('engine-query') ?? ''); if (state.pageBuild ?? state.build?.revision) q.set('b', state.pageBuild ?? state.build.revision); engine.urlSearch = q.toString() ? `?${q}` : ''; if (!keep && engine.prewarmed) engine.takePrewarmed(); }   // the Worker's URL carries the build it belongs to (a Worker started ahead of the Run for another URL is not used)
    if (keep) { state.engineWorker = engine.beginRun({ appKey: appKeyOf() }); trace.append(`engine Worker: ${state.engineWorker.text}`); }   // keepworker: a kept Worker is reused for the same app and build, else a fresh one says why
    state.engine = engine; bindEngine(engine); if (choice === 'binary') watchStall(engine);
    // a Worker that sends nothing for a long time while the app starts is reported, not waited for (the page's own clock; state.watchdogMs, 45 s)
    clearTimeout(state.watchdog); const guard = () => { if (!state.busy || view.hasFrame) return; if (state.debugPaused) { state.watchdog = setTimeout(guard, 1000); return; } const quiet = performance.now() - (engine.lastMessageAt ?? performance.now()); if (quiet > (state.watchdogMs ?? 45000)) { state.watchdogFired = true; trace.append(`the engine sent nothing for ${(quiet / 1000).toFixed(0)} s while starting`); engine.stop().catch(() => {}); fail({ message: `The engine Worker sent nothing for ${(quiet / 1000).toFixed(0)} s while the app was starting (it died or never answered).`, phase: 'engine' }); state.busy = false; updateRunButton(); } else state.watchdog = setTimeout(guard, 1000); }; state.watchdog = setTimeout(guard, 1000);
    if (choice === 'source-dev') await runSourceDev(engine); else await runBinary(engine, launchURL);
    state.running = !state.exited; codePanel.setRunning(state.running); layoutPanel.setRunning(state.running);   // a short program may already have ended while start() was answering
  } catch (error) {
    state.engine = null; for (const off of offEvents) off(); offEvents = [];
    const unavailable = error instanceof EngineUnavailable;
    const message = unavailable ? error.message : `${engine.label}: ${error?.message ?? error}`;
    setStatus(message, 'error'); trace.append(`Run: ${message}`);
    if (unavailable && error.unreachable) { showError('Could not reach the engine', `${message}. Nothing is missing that the page knows of: the request got no answer. Check the connection and retry.`, undefined, () => run()); return; }
    diagnostics.report({ unsupported: (error.missing ?? []).map((name) => ({ kind: 'engine', name })), tolerated: [], summary: message });
    fail({ kind: error?.kind, step: error?.step, message: unavailable ? `${message}${error.missing?.length ? `\nMissing:\n- ${error.missing.join('\n- ')}` : ''}` : (error?.message ?? String(error)), stack: error?.workerStack ?? error?.stack, phase: state.watchdogFired ? 'engine' : error?.phase, sentence: unavailable ? 'The binary engine is not available in this build of the page, so no app can run.' : state.watchdogFired ? 'The engine stopped answering, so the app could not run.' : undefined });
  } finally { clearTimeout(state.watchdog); state.busy = false; updateRunButton(); notifyFrameWaiters(); }
}
/** The core part of the system image's manifest the site serves (engines/manifest.json binary.systemImageManifest, tools/split-sysimage-manifest.mjs: the
 *  on-demand entries apart), or 'manifest.json' (the whole one); ?engine-query=manifestsplit=0 reads the whole one. */
function systemImageManifestName() { const n = engines.binary.manifestEntry?.systemImageManifest; return typeof n === 'string' && /^[\w.-]+\.json$/.test(n) && runQuery().get('manifestsplit') !== '0' ? n : 'manifest.json'; }
/** The page's ?engine-query= switches (also handed to the engine Worker). */
function runQuery() { return new URLSearchParams(new URLSearchParams(location.search).get('engine-query') ?? ''); }
/** The site's build-info.json as served now (null when absent or unreadable): asked by run() as the Run starts, beside the engine's availability check, and read by verifyBuild. */
const askBuildInfo = () => fetch(new URL('./build-info.json', location.href), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
/** Version skew: a tab that holds an older copy of the lab than the site now serves, or a Worker or stored format from another build, stops by name ("reload") instead of running a mix. */
async function verifyBuild(engine) {
  await state.tabs;   // build-info.json (read at page load; present on a published site only)
  const mine = state.pageBuild ?? state.build?.revision ?? null, skew = (message) => Object.assign(new Error(message), { kind: 'skew', phase: 'start' });
  const asked = state.buildInfoAsked; state.buildInfoAsked = null;
  if (mine) { const fresh = await (asked ?? askBuildInfo()); if (fresh?.revision && fresh.revision !== mine) throw skew(`this tab was loaded as build ${mine} and the site now serves build ${fresh.revision}`); }
  const h = await engine.call('hello').catch((error) => { throw /no operation hello/.test(error?.message ?? '') ? skew('the engine Worker is an older copy: it does not know the start-up handshake') : error; });
  if (h.protocol !== PROTOCOL) throw skew(`the page speaks protocol ${PROTOCOL} and the engine Worker ${h.protocol} (an older cached copy of one of them)`);
  if (mine && h.build && h.build !== mine) throw skew(`the page is build ${mine} and the engine Worker was loaded as build ${h.build}`);
  if (h.formats?.container !== FORMAT) throw skew(`the page reads stored data format ${FORMAT} and the engine Worker ${h.formats?.container}`);
  trace.append(`build check: page ${mine ?? 'unversioned (local)'}, Worker ${h.build ?? 'unversioned'}, protocol ${PROTOCOL}, stored data format ${FORMAT}`);
}
/** The files this app's earlier Runs inflated from its archive, kept here between Runs (the engine Worker is stopped each time, so it cannot keep them): a Run of the same app (same file name, size, date, bundle id) gets them back and
 *  skips the inflate and CRC pass. One app at a time, at most KEEP_INFLATED_MAX bytes; a different app replaces them. A Run reports how many it was given (diagnostics summary "app files"). */
const KEEP_INFLATED_MAX = 8 * 1048576;
const KEEP_INFLATED_LARGE_APP_MAX = 4 * 1048576;
function keepInflatedLimit() {
  const exeSize = state.info?.executable?.size ?? 0, totalSize = state.info?.totalSize ?? 0;
  return exeSize > 128 * 1048576 || totalSize > 256 * 1048576 ? KEEP_INFLATED_LARGE_APP_MAX : KEEP_INFLATED_MAX;
}
function keptInflated() {
  const input = state.openInput; if (!(input instanceof Blob) || state.keepInflated === false || keepWorkerOn()) return null;
  const maxBytes = keepInflatedLimit();
  const key = `${input.name ?? ''}|${input.size}|${input.lastModified ?? 0}|${state.info?.bundleId ?? ''}`;
  if (state.inflatedKept?.key !== key) state.inflatedKept = { key, files: new Map(), bytes: 0, skipped: 0 };
  const k = state.inflatedKept;
  return { key, maxBytes, list: () => [...k.files.entries()].map(([path, f]) => ({ path, ...f })), add(file) { if (k.files.has(file.path)) return; if (k.bytes + file.bytes.length > maxBytes) { k.skipped++; return; } k.files.set(file.path, { crc: file.crc, size: file.size, bytes: file.bytes }); k.bytes += file.bytes.length; } };
}
async function runBinary(engine, launchURL) {
  const systemImageWarm = stopSysWarm();   // the page's warm-up stops here; what it still has in flight is waited for by the Worker, not fetched twice
  const handOverPromise = state.bundle.handOver ? state.bundle.handOver() : null;
  await verifyBuild(engine);
  state.runGeom = geometryFor(state.settings);
  if (handOverPromise) {
    const { bytes, file, prefix, preloaded: fromAnalysis } = await handOverPromise, kept = keptInflated();
    const keptList = kept?.list() ?? [];
    const preloaded = keptList.slice();
    const haveRel = new Set(keptList.map((f) => { const i = f.path.indexOf(`${state.info?.bundleDir ?? ''}/`); return i >= 0 ? f.path.slice(i + (state.info?.bundleDir?.length ?? 0) + 1) : f.path; }));
    const xfer = bytes?.buffer ? [bytes.buffer] : [];
    for (const f of fromAnalysis ?? []) {
      if (haveRel.has(f.relPath)) continue;
      preloaded.push({ ...f, fromAnalysis: true });
      if (f.bytes?.buffer && !xfer.includes(f.bytes.buffer)) xfer.push(f.bytes.buffer);
    }
    await engine.loadApp({ info: state.info, archive: { bytes, file, prefix, preloaded, keep: state.keepInflated !== false && !!kept, keepMax: kept?.maxBytes ?? KEEP_INFLATED_MAX } }, xfer);
  }   // the archive moves to the Worker, which reads each file from it when asked; the page reads the File again if it needs a file later
  else if (Array.isArray(state.openInput)) {   // a folder: the engine Worker reads each File itself (no byte passes through this thread)
    const rel0 = state.bundle.paths()[0], first = state.openInput.find((f) => f.path === rel0 || f.path.endsWith(`/${rel0}`)), prefix = first ? first.path.slice(0, first.path.length - rel0.length) : '', byPath = new Map(state.openInput.map((f) => [f.path, f.file]));
    await engine.loadApp({ info: state.info, blobs: state.bundle.paths().map((path) => ({ path, blob: byPath.get(`${prefix}${path}`) })).filter((b) => b.blob) });
  } else { const files = []; for (const path of state.bundle.paths()) files.push({ path, bytes: await state.bundle.read(path) }); await engine.loadApp({ info: state.info, files }, files.map((f) => f.bytes.buffer)); }   // a bare program: one small file   // read() hands a fresh copy: transferred
  showLaunchScreen(); state.lastDeviceSent = JSON.stringify(deviceConfigFor(state.settings)); await engine.start({ ...deviceConfigFor(state.settings), headlessRender: headlessForLoad(), breakpoints: codePanel.getBreakpoints(), launchURL, network: environment().network, systemImageWarm, systemImageManifest: systemImageManifestName(), ...(state.engineWorker ? { engineWorker: state.engineWorker } : {}) }); engine.setEnvironment(environment());
  harReplayPanel.attach();
  engine.setPluginPower?.(pluginsPanel?.power ?? 'normal');
  pluginHost?.vmChanged?.();
}
async function runSourceDev(engine) {
  const s = state.settings, args = s.devSample ? ['--sample', String(s.devSample)] : [];
  const input = state.devModuleBytes ? { bytes: state.devModuleBytes, name: state.devModuleName, args } : { url: new URL(s.devModule || DEFAULT_MODULE, location.href).href, name: (s.devModule || DEFAULT_MODULE).split('/').pop(), args };
  const info = await engine.loadApp(input);
  if (!state.info) showInfo(info);
  trace.append(`Source-built module loaded: ${info.name}`);
  const mark = document.createElement('div'); mark.id = 'ios-devmark'; mark.className = 'ios-devmark'; mark.textContent = 'source-built module · not the dropped app'; $('ios-screen').append(mark);
  await engine.start({ ...deviceConfigFor(s), headlessRender: headlessForLoad() }); engine.setEnvironment(environment());
}
$('demo-button').addEventListener('click', async () => { state.settings.engine = 'source-dev'; applySettings({ pushToEngine: false }); await run(); });
$('dev-module-file').addEventListener('change', async () => { const f = $('dev-module-file').files[0]; if (!f) return; state.devModuleBytes = new Uint8Array(await f.arrayBuffer()); state.devModuleName = f.name; $('dev-module-note').textContent = `Using ${f.name} from this computer.`; });
$('trace').addEventListener('toggle', () => {});

// ----------------------------------------------------------------------------------------------------------- photo, record
let renderFrameInFlight = null;
async function ensureRenderedFrame() {
  if (!state.running || !state.engine) return state.lastFrame;
  flushPendingFrame();
  const needsPaint = !view.hasPainted || !!state.lastFrame?.headless;
  if (!needsPaint) return state.lastFrame;
  if (renderFrameInFlight) return renderFrameInFlight;
  const engine = state.engine, runSeq = state.runSeq;
  renderFrameInFlight = (async () => {
    const f = state.lastFrame;
    const needsWorker = !f || f.deferredBitmaps === true || (!f.commands && !f.binary && !f.rawJson);
    if (needsWorker && typeof engine.renderFrame === 'function') await engine.renderFrame();
    if (state.settings.renderer === 'gpu') await view.rendererReady().catch(() => {});
    if (state.engine !== engine || !state.running || state.runSeq !== runSeq) return state.lastFrame;
    if (state.lastFrame && (state.lastFrame.headless || !view.hasPainted)) {
      paintMaterializedFrame(state.lastFrame, { keepHeadlessBadge: headlessForLoad() && !recordingRestoresHeadless, recount: true });
    }
    return state.lastFrame;
  })().finally(() => { renderFrameInFlight = null; });
  return renderFrameInFlight;
}
let recorder = null, recordingStarting = false, recordingRestoresHeadless = false;
function restoreHeadlessAfterRecording({ skipWorker = false } = {}) {
  if (!recordingRestoresHeadless) return;
  recordingRestoresHeadless = false;
  if (!skipWorker && headlessForLoad() && state.running && state.engine?.setHeadless) {
    state.engine.setHeadless(true).catch(() => {});
    view.setHeadlessBadge(true);
  }
}
$('device-photo').addEventListener('click', async () => {
  const button = $('device-photo'); button.disabled = true;
  try {
    await ensureRenderedFrame();
    await new Promise((resolve) => view.compositeCanvas().toBlob((blob) => { view.releaseComposite?.(); if (blob) { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `ios-screen-${Date.now()}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); } resolve(); }, 'image/png'));
  } finally { button.disabled = false; }
});
$('device-record').addEventListener('click', async () => {
  const button = $('device-record');
  if (recordingStarting) return;
  if (recorder) { recorder.stop(); return; }
  if (typeof MediaRecorder !== 'function' || !view.canvas.captureStream) { setStatus('This browser cannot record the screen', 'error'); return; }
  if (headlessForLoad() && state.running && state.engine?.setHeadless) {
    recordingStarting = true; recordingRestoresHeadless = true; button.disabled = true;
    try {
      await state.engine.setHeadless(false);
      await ensureRenderedFrame();
    } catch (error) {
      restoreHeadlessAfterRecording();
      setStatus(`The screen could not be recorded: ${error?.message ?? error}`, 'error');
      return;
    } finally {
      recordingStarting = false; button.disabled = false;
    }
    if (!state.running) { restoreHeadlessAfterRecording({ skipWorker: true }); return; }
  }
  const chunks = []; const composite = view.compositeCanvas(), redraw = setInterval(() => view.compositeCanvas(), 33); recorder = new MediaRecorder(composite.captureStream(30), { mimeType: 'video/webm' });   // the app's canvas with the status bar over it
  recorder.addEventListener('stop', () => { clearInterval(redraw); view.releaseComposite?.(); });
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = () => { const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' })), a = document.createElement('a'); a.href = url; a.download = `ios-screen-${Date.now()}.webm`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); recorder = null; button.setAttribute('aria-pressed', 'false'); button.querySelector('.dm-label').textContent = 'Record'; restoreHeadlessAfterRecording(); };
  recorder.start(); button.setAttribute('aria-pressed', 'true'); button.querySelector('.dm-label').textContent = 'Stop recording';
});

// ------------------------------------------------------------------------------------------------------------ examples
const examples = createExamples({ $, base: EXAMPLES_BASE, onOpen: async (url, id, ref) => { await openFromUrl(url, id, ref); toolDock.close(); }, onRun: async (url, id, ref) => { await openFromUrl(url, id, ref); toolDock.close(); } });   // opening an example launches it, as any app
// the reference states of the examples (examples/make-screenshots.sh): the launch arguments the simulator screenshots were taken with
const EXAMPLE_ARGS = { '10-realistic': '--favorites 2,5' };
async function openFromUrl(url, id, ref) {
  state.settings.launchArgs = EXAMPLE_ARGS[id] ?? ''; applySettings({ pushToEngine: false });
  const response = await fetch(url); const bytes = await response.arrayBuffer();
  const file = new File([bytes], `${id}.ipa`); state.example = id; await openApp(file, { ref });
}

// -------------------------------------------------------------------------------------------------------------------- go
initCollapsibleSections($('control-panel')); initHelpTips($('control-panel'), { modalHost }); initControlPanelUI($('control-panel'));
state.settings.devModule ||= '';
fetch(new URL('./ios/status-bar-metrics.json', import.meta.url)).then((r) => r.json()).then((m) => { view.setStatusMetrics(m); window.iosLab.statusMetrics = m; }).catch((e) => trace.append(`status bar metrics not loaded: ${e.message}`));
applySettings({ pushToEngine: false });
refreshFiles(); showInfo(null);
// build-info.json exists only on a published site: "tabs": { "examples": false, "diagnostics": false } leaves those tabs out entirely (no button, no panel, no probe
// request); locally (no build-info.json) every tab is there. "examples": false (older sites) also leaves the example list out.
state.tabs = fetch(new URL('./build-info.json', location.href), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((info) => {
  const tabs = { examples: info?.tabs?.examples ?? true, diagnostics: info?.tabs?.diagnostics ?? true };
  for (const [name, id] of Object.entries(OPTIONAL_TABS)) { if (tabs[name]) $(id).hidden = false; else { $(id).hidden = true; $('tool-dock').querySelector(`[data-tool="${name}"]`)?.remove(); } }
  state.build = info; renderDiagSummary(); checkPageBuild(); $('licenses-nav').hidden = !info; state.tabsShown = tabs; document.documentElement.dataset.tabs = Object.entries(tabs).filter(([, v]) => v).map(([k]) => k).join(' ');
  examples.refresh({ published: tabs.examples && info?.examples !== false });
  return tabs;
});
/** The build this page's own files belong to (stamped on index.html by tools/version-modules.mjs) against the build the site serves NOW: a tab, or a cached index.html, from an older deploy is told so at once. */
state.pageBuild = document.querySelector('meta[name="lab-build"]')?.content ?? null;
function checkPageBuild() { if (state.pageBuild && state.build?.revision && state.pageBuild !== state.build.revision) fail({ kind: 'skew', phase: 'start', message: `this page is build ${state.pageBuild} and the site now serves build ${state.build.revision}` }); }
// the start-up check of the engine; opening an app waits for it, so the two never compete (a large bundle read while the manifest request is in flight)
state.availability = engines.binary.available().then((a) => { state.availableAtLoad = a; state.availableAtLoadAt = performance.now(); trace.append(a.ok ? 'Binary engine module found.' : a.unreachable ? `Could not reach ${a.unreachable.url}: ${a.unreachable.reason} (Run asks again)` : `Binary engine not available yet: ${a.missing.length} pieces missing (see Run).`); return a; }).finally(() => { state.availability = null; });
// what this site serves: a system image of the release configuration only (the public site) leaves the Debug SwiftUI option out (a debug run would fetch files that are
// not there); a development engine that is not part of the site leaves its "Run source-built sample" control out
state.availability?.then?.((a) => (a.ok ? fetch(new URL(`./engines/binary/runtime/system-image/${systemImageManifestName()}`, location.href), { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)) : null)).then((m) => {
  if (!m) return;
  const only = /release only/i.test(m.served?.configuration ?? '') ? m.served.configuration : Object.entries(m.files ?? {}).find(([, e]) => e?.notPublished) ? 'the debug variants are not published' : null;
  if (only) { state.releaseOnly = only; syncControls(); trace.append(`SwiftUI image: this site serves the release build only (${only})`); }
}).catch(() => {});
// which libswiftCore the page's image carries, named by the FILE (its LC_UUID against the swiftrt front's records: tools/swiftcore-record.mjs), in the trace and the diagnostics summary; a run names the one it really mapped (below)
state.availability?.then?.((a) => (a.ok ? fetch(new URL('./engines/binary/runtime/swiftcore.json', location.href), { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)) : null)).then((j) => {
  if (!j?.uuid) return; state.swiftcore = j; const rt = swiftRuntimeOfImage(j); trace.append(swiftRuntimeLine(rt, { fromRun: false, choice: j.choice }));
}).catch(() => {});
refreshInstalled();
// the development engine's control exists only where that engine is served (never on the public site): removed otherwise, label and all
engines['source-dev'].available({ delays: [0, 800] }).then((a) => { const row = $('demo-row'); if (a.ok) row.hidden = false; else row.remove(); if (!a.ok && state.settings.engine === 'source-dev') { state.settings.engine = 'binary'; applySettings({ pushToEngine: false }); } });
{ const query = new URLSearchParams(location.search).get('engine-query'); if (query) engines.binary.urlSearch = `?${query}`; }   // dev switch for the binary Worker, e.g. ?engine-query=disable=memory64
// simctl and the device controls use the same installation, engine and settings paths.
async function openSimctlURL(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('expected an absolute URL'); }
  const scheme = url.protocol.slice(0, -1);
  if (['http', 'https', 'file', 'data', 'javascript', 'blob', 'about'].includes(scheme)) {
    throw new Error(`${scheme}: openurl currently supports custom URL schemes registered in CFBundleURLTypes`);
  }
  const declaresScheme = (schemes) => schemes?.some((candidate) => typeof candidate === 'string' && candidate.toLowerCase() === scheme);
  if (state.running && state.engine === engines.binary && declaresScheme(state.info?.urlSchemes)) {
    const result = await openLink(url.href);
    if (!result.delivered) throw new Error(result.reason ?? 'the running app could not receive the link');
    return `Queued ${url.href} for ${state.info.bundleId}`;
  }
  const handlers = [];
  for (const app of await installedApps.list()) {
    if (app.broken || app.bundleId.startsWith('command:')) continue;
    let schemes = app.urlSchemes;
    // Records from earlier builds have no scheme index. Read only the installed bundle's Info.plist.
    if (!schemes) {
      try {
        const record = await installedApps.get(app.bundleId);
        if (!record) continue;
        schemes = await analysis.readURLSchemes(record.input);
      } catch { continue; }
    }
    if (declaresScheme(schemes)) handlers.push(app.bundleId);
  }
  if (!handlers.length) throw new Error(`no installed app registers ${scheme}:`);
  if (handlers.length > 1) throw new Error(`${scheme}: is registered by ${handlers.join(', ')}. Launch the app you want first.`);
  const id = handlers[0];
  if (!(await launchInstalled(id, url.href))?.canRun) throw new Error(`could not load ${id}`);
  await state.launch;
  if (!state.running) throw new Error(`${id} did not start. See the execution log.`);
  return `Started ${id} with ${url.href}. See the execution log for delivery.`;
}

const simctlContext = (choose = null) => ({
  identity: {
    name: state.settings.device === 'custom' ? 'Custom device' : deviceById(state.settings.device).name,
    runtime: `iOS ${SYSTEM_VERSION}`,
    ...(simctlBridgeState.udid ? { udid: simctlBridgeState.udid } : {}),
  },
  apps: installedApps.list,
  async openURL(url) {
    if (state.busy) throw new Error('the device is busy opening an app');
    return openSimctlURL(url);
  },
  async install(path) {
    if (!choose) throw new Error('install requires a file picker in Terminal');
    if (state.busy) throw new Error('the device is busy opening an app');
    if (!/\.(app\/?|ipa|zip)$/i.test(path)) throw new Error('choose a .app folder, .ipa or .zip');
    const input = await choose(path);
    if (state.busy) throw new Error('the device is busy opening an app');
    // The file is installed through normal bundle analysis; opening it for analysis also returns the device to Home.
    const info = await openApp(input, { autoRun: false });
    if (!info?.canRun || !state.installed) throw new Error('installation failed. See the execution log.');
    return `Installed ${state.installed.bundleId}`;
  },
  async launch(id) {
    if (state.busy) throw new Error('the device is busy opening an app');
    if (state.running && installedApps.installKey(state.info) === id) return `${id} is already running`;
    if (!(await launchInstalled(id))?.canRun) throw new Error(`could not load ${id}`);
    await state.launch;
    if (!state.running && (state.failure || !state.exited)) throw new Error(`${id} did not start. See the execution log.`);
    return `Started ${id}`;
  },
  async terminate(id) {
    if (state.busy || !state.running || installedApps.installKey(state.info) !== id) throw new Error(`${id} is not available to terminate`);
    await goHome();
    return `Terminated ${id}`;
  },
  async uninstall(id) {
    if (state.busy) throw new Error('the device is busy opening an app');
    if (!await installedApps.get(id, { meta: true })) throw new Error(`${id} is not installed`);
    await removeInstalled(id, false);
    return `Uninstalled ${id}; container data kept`;
  },
  async screenshot() {
    await ensureRenderedFrame();
    return new Promise((resolve, reject) => view.compositeCanvas().toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('the device screen could not be captured'));
    }, 'image/png'));
  },
  appearance(value) {
    if (value) { state.settings.dark = value === 'dark'; applySettings(); }
    return state.settings.dark ? 'dark' : 'light';
  },
  logs: () => consolePanel.entries.map((entry) => `${entry.stream}: ${entry.message}`).join('\n'),
});

createTerminal($('simctl-terminal'), (line, choose) => runSimctl(line, simctlContext(choose)));

// ------------------------------------------------------------------------------------------------------------- plugins
// Page plugins (matching apk-browser-lab contracts): each enabled plugin runs in its own module Web Worker and reads
// live ViewModels, Swift stores, ObjC objects, layout bounds, console logs and network requests without mutating the app.
const pluginModals = new Map();
function closePluginModals(pluginId) {
  for (const [, entry] of [...pluginModals]) {
    if (entry.pluginId === pluginId) entry.modal.close('stopped');
  }
}

labHighlights = (() => {
  const items = new Map();
  let seq = 0;
  const layer = () => $('lab-highlight-layer');
  const sanitizeColor = (value) => (typeof value === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\)|hsla?\([\d.,\s%deg]+\)|[a-z]{3,20})$/i.test(value.trim()) ? value.trim() : '#ff3d7f');
  function sync() {
    const root = layer();
    if (!root) return;
    if (!items.size || !state.lastFrame) { root.replaceChildren(); return; }
    const elements = layoutBoundsFromFrame(state.lastFrame);
    const nodes = [];
    for (const item of items.values()) {
      const matched = item.target ? matchFrameTargets(elements, item.target) : [];
      const list = item.all ? matched.slice(0, 32) : (matched.length ? [matched[0]] : []);
      const drawList = list.length ? list.map((m) => ({ bounds: m.bounds, el: m })) : (item.fallbackBounds ? [{ bounds: item.fallbackBounds, el: null }] : []);
      for (const { bounds, el } of drawList) {
        if (!bounds) continue;
        const pad = item.padding || 0;
        const left = bounds.left - pad, top = bounds.top - pad;
        const width = Math.max(2, bounds.right - bounds.left + pad * 2);
        const height = Math.max(2, bounds.bottom - bounds.top + pad * 2);
        const box = document.createElement('div');
        box.className = 'lab-highlight';
        box.style.left = `${left}px`;
        box.style.top = `${top}px`;
        box.style.width = `${width}px`;
        box.style.height = `${height}px`;
        box.style.borderColor = item.color;
        if (item.width) box.style.borderWidth = `${item.width}px`;
        if (item.style) box.style.borderStyle = item.style;
        if (item.fill) {
          const fill = document.createElement('div');
          fill.className = 'lab-highlight-fill';
          fill.style.background = item.color;
          box.append(fill);
        }
        const autoLbl = item.label === true ? (el?.texts?.[0] ?? el?.contentDescriptions?.[0] ?? el?.kind ?? `${Math.round(width)}×${Math.round(height)}`) : item.label;
        if (autoLbl) {
          const lbl = document.createElement('span');
          lbl.className = 'lab-highlight-label';
          lbl.dataset.place = top < 20 ? 'inside' : 'above';
          lbl.style.background = item.color;
          lbl.textContent = String(autoLbl).slice(0, 80);
          box.append(lbl);
        }
        nodes.push(box);
      }
    }
    root.replaceChildren(...nodes);
  }
  function action(caller, args = {}) {
    const op = String(args.op ?? 'show');
    if (op === 'show') {
      const id = args.id ? String(args.id).slice(0, 80) : `hl-${++seq}`;
      const opts = args.options && typeof args.options === 'object' ? args.options : {};
      const first = Array.isArray(args.matches) ? args.matches[0] : null;
      const key = `${caller.id}:${id}`;
      const prev = items.get(key);
      if (prev?.timer) clearTimeout(prev.timer);
      let ownerCount = 0;
      for (const v of items.values()) if (v.pluginId === caller.id && v.id !== id) ownerCount++;
      if (ownerCount >= 32) throw Object.assign(new Error('Extension highlight limit (32) reached.'), { code: 'limit' });
      const padding = Number.isFinite(opts.padding) ? Math.max(-20, Math.min(48, Number(opts.padding))) : 0;
      const dur = Number.isFinite(opts.durationMs) ? Math.max(100, Math.min(60000, Number(opts.durationMs))) : 0;
      const entry = {
        id,
        pluginId: caller.id,
        target: args.target,
        all: opts.all === true,
        padding,
        fallbackBounds: first?.bounds ?? null,
        color: sanitizeColor(opts.color),
        fill: opts.fill !== false,
        label: opts.label === true ? true : (opts.label ? String(opts.label).slice(0, 80) : ''),
        width: Number.isFinite(opts.width) ? Math.max(1, Math.min(8, Math.round(opts.width))) : 2,
        style: ['solid', 'dashed', 'dotted'].includes(opts.style) ? opts.style : 'solid',
        timer: dur ? setTimeout(() => { items.delete(key); sync(); }, dur) : null,
      };
      items.set(key, entry);
      sync();
      return { id, matched: Array.isArray(args.matches) ? args.matches.length : 0, bounds: first?.bounds ?? null };
    }
    if (op === 'update') {
      const entry = items.get(`${caller.id}:${String(args.id ?? '')}`);
      if (!entry) throw Object.assign(new Error('Highlight removed or unknown.'), { code: 'not-found' });
      const opts = args.options && typeof args.options === 'object' ? args.options : {};
      if (opts.color !== undefined) entry.color = sanitizeColor(opts.color);
      if (opts.fill !== undefined) entry.fill = !!opts.fill;
      if (opts.label !== undefined) entry.label = opts.label === true ? true : String(opts.label ?? '').slice(0, 80);
      if (opts.padding !== undefined && Number.isFinite(opts.padding)) entry.padding = Math.max(-20, Math.min(48, Number(opts.padding)));
      if (opts.all !== undefined) entry.all = !!opts.all;
      if (opts.width !== undefined && Number.isFinite(opts.width)) entry.width = Math.max(1, Math.min(8, Math.round(opts.width)));
      if (opts.style !== undefined && ['solid', 'dashed', 'dotted'].includes(opts.style)) entry.style = opts.style;
      sync();
      return { id: entry.id, color: entry.color, label: entry.label };
    }
    if (op === 'remove') {
      const key = `${caller.id}:${String(args.id ?? '')}`;
      const existing = items.get(key);
      if (existing?.timer) clearTimeout(existing.timer);
      const removed = items.delete(key) ? 1 : 0;
      sync();
      return { removed };
    }
    if (op === 'clear') {
      let removed = 0;
      for (const [k, v] of [...items]) if (v.pluginId === caller.id) { if (v.timer) clearTimeout(v.timer); items.delete(k); removed++; }
      sync();
      return { removed };
    }
    if (op === 'list') {
      return [...items.values()].filter((v) => v.pluginId === caller.id).map((v) => ({ id: v.id, color: v.color, label: v.label }));
    }
    throw Object.assign(new Error(`Unknown highlight operation: ${op}`), { code: 'bad-args' });
  }
  function closeOwner(pluginId) {
    let changed = false;
    for (const [k, v] of [...items]) if (v.pluginId === pluginId) { if (v.timer) clearTimeout(v.timer); items.delete(k); changed = true; }
    if (changed) sync();
  }
  return { action, sync, closeOwner };
})();

async function capturePluginImage({ region = null, padding = 0, maxWidth = null, type = 'image/png', quality = undefined, preferDataUrl = false } = {}) {
  await ensureRenderedFrame();
  const src = view.compositeCanvas();
  if (!src || !src.width || !src.height) throw Object.assign(new Error('No frame on screen yet.'), { code: 'no-frame' });
  const geom = geometryFor(state.settings);
  const scaleX = src.width / Math.max(1, geom.width);
  const scaleY = src.height / Math.max(1, geom.height);
  let sx = 0, sy = 0, sw = src.width, sh = src.height;
  if (region) {
    const padPx = Math.max(0, Number(padding) || 0);
    const x1 = Math.max(0, Math.floor((region.left - padPx) * scaleX));
    const y1 = Math.max(0, Math.floor((region.top - padPx) * scaleY));
    const x2 = Math.min(src.width, Math.ceil((region.right + padPx) * scaleX));
    const y2 = Math.min(src.height, Math.ceil((region.bottom + padPx) * scaleY));
    if (x2 > x1 && y2 > y1) { sx = x1; sy = y1; sw = x2 - x1; sh = y2 - y1; }
  }
  let dw = sw, dh = sh;
  if (Number.isFinite(maxWidth) && maxWidth > 0 && dw > maxWidth) {
    const ratio = maxWidth / dw;
    dw = Math.max(1, Math.round(dw * ratio));
    dh = Math.max(1, Math.round(dh * ratio));
  }
  let out = src;
  if (sx !== 0 || sy !== 0 || sw !== src.width || sh !== src.height || dw !== src.width || dh !== src.height) {
    out = document.createElement('canvas');
    out.width = dw; out.height = dh;
    out.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
  }
  const mime = type === 'image/jpeg' || type === 'image/webp' ? type : 'image/png';
  const rawQ = Number(quality);
  const q = Number.isFinite(rawQ) ? Math.max(0.1, Math.min(1, rawQ > 1 ? rawQ / 100 : rawQ)) : (mime === 'image/png' ? undefined : 0.85);
  if (preferDataUrl && typeof out.toDataURL === 'function') {
    const dataUrl = out.toDataURL(mime, q);
    const comma = dataUrl.indexOf(',');
    if (comma >= 0) return { base64: dataUrl.slice(comma + 1), type: mime, width: dw, height: dh };
  }
  const blob = await new Promise((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), mime, q));
  return { blob, type: mime, width: dw, height: dh };
}

const pendingRouteDecisions = new Map();
const updateTabsVisibility = () => {
  const bar = $('lab-side-tabs-bar'), panes = $('lab-side-tabs-panes');
  const has = sideTabs.list().length > 0;
  if (bar) bar.hidden = !has;
  if (panes) panes.hidden = !has;
};
async function updateAppModifiedBadge() {
  const badge = $('app-modified-badge');
  if (!badge) return;
  let mod = netRouteCtrl.list().length > 0;
  if (!mod && state.running && state.engine?.worker) {
    try {
      const h = await state.engine.methodHook({ op: 'list' });
      if (h?.hooks?.length) mod = true;
    } catch { /* ignore */ }
    if (!mod) {
      try {
        const files = await state.engine.codeService('listFiles', { limit: 200 });
        if ((files?.files ?? []).some((f) => f.modified)) mod = true;
      } catch { /* ignore */ }
    }
  }
  badge.hidden = !mod;
}
const netRouteCtrl = new NetRouteController({
  onSync: (rules) => state.engine?.setNetworkRoutes?.(rules),
  onChange: () => updateAppModifiedBadge(),
});
const sideTabs = new SideTabManager({
  onMessage: (ev) => pluginHost?.notifyOwner?.(ev.owner, 'tab-message', ev),
  onClosed: (ev) => { updateTabsVisibility(); pluginHost?.notifyOwner?.(ev.owner, 'tab-closed', ev); },
});
sideTabs.mount({ tabBar: $('lab-side-tabs-bar'), hostPane: $('lab-side-tabs-panes') });
const overlays = new OverlayManager({
  onMessage: (ev) => pluginHost?.notifyOwner?.(ev.owner, 'overlay-message', ev),
  onClosed: (ev) => pluginHost?.notifyOwner?.(ev.owner, 'overlay-closed', ev),
});
overlays.mount($('lab-overlay-layer'));
const debuggerCtrl = new DebuggerController({ getEngine: () => state.engine });
const resolvePointFromTarget = (target) => {
  if (target && Number.isFinite(target.x) && Number.isFinite(target.y)) return { x: target.x, y: target.y };
  const elements = layoutBoundsFromFrame(state.lastFrame);
  const hit = matchFrameTargets(elements, target)[0];
  if (!hit?.bounds) throw Object.assign(new Error('Target component not found on screen.'), { code: 'not-found' });
  return { x: (hit.bounds.left + hit.bounds.right) / 2, y: (hit.bounds.top + hit.bounds.bottom) / 2 };
};

const pluginActions = {
  async reload(plugin, args = {}) {
    if (args.mode === 'reopen' && state.running) await goHome();
    await relaunch();
    return { reloaded: true };
  },
  async tap(_plugin, args = {}) {
    if (!state.running || !state.engine) throw Object.assign(new Error('No app is running.'), { code: 'no-app' });
    const pt = resolvePointFromTarget(args.target);
    const hold = Math.max(10, Math.min(5000, Number(args.holdMs) || 50));
    state.engine.pointer('down', pt.x, pt.y, performance.now());
    await new Promise((r) => setTimeout(r, hold));
    state.engine?.pointer('up', pt.x, pt.y, performance.now());
    return { tapped: pt };
  },
  async doubleTap(plugin, args = {}) {
    await pluginActions.tap(plugin, args);
    await new Promise((r) => setTimeout(r, 80));
    return pluginActions.tap(plugin, args);
  },
  async longPress(plugin, args = {}) {
    return pluginActions.tap(plugin, { ...args, holdMs: Math.max(500, Number(args.holdMs) || 650) });
  },
  async swipe(_plugin, args = {}) {
    if (!state.running || !state.engine) throw Object.assign(new Error('No app is running.'), { code: 'no-app' });
    const from = resolvePointFromTarget(args.from);
    const to = args.to && (args.to.x !== undefined || args.to.text !== undefined || args.to.key !== undefined)
      ? resolvePointFromTarget(args.to)
      : { x: from.x + (Number(args.dx) || 0), y: from.y + (Number(args.dy) || 0) };
    const ms = Math.max(16, Math.min(5000, Number(args.durationMs) || 250));
    const t0 = performance.now();
    state.engine.pointer('down', from.x, from.y, t0);
    for (;;) {
      await new Promise((r) => setTimeout(r, 16));
      if (!state.running || !state.engine) break;
      const p = Math.min(1, (performance.now() - t0) / ms);
      state.engine.pointer('move', from.x + (to.x - from.x) * p, from.y + (to.y - from.y) * p, performance.now());
      if (p >= 1) break;
    }
    state.engine?.pointer('up', to.x, to.y, performance.now());
    return { from, to };
  },
  async type(_plugin, args = {}) {
    if (!state.running || !state.engine) throw Object.assign(new Error('No app is running.'), { code: 'no-app' });
    const field = document.getElementById('ios-text-input');
    if (!field) throw Object.assign(new Error('No focused text field.'), { code: 'no-focus' });
    field.focus();
    field.value = String(args.value ?? '');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    if (args.submit) field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    return { typed: field.value.length };
  },
  key(_plugin, args = {}) {
    if (!state.running || !state.engine) throw Object.assign(new Error('No app is running.'), { code: 'no-app' });
    const k = String(args.key ?? '');
    state.engine.key('down', k, k, args.modifiers ?? {}, args.text ?? k);
    state.engine.key('up', k, k, args.modifiers ?? {}, '');
    return { key: k };
  },
  async home() { await goHome(); return { home: true }; },
  async wait(_plugin, args = {}) {
    const ms = Math.max(100, Math.min(30000, Number(args.timeoutMs) || 5000));
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const hits = matchFrameTargets(layoutBoundsFromFrame(state.lastFrame), args.target);
      if (hits.length) return hits;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw Object.assign(new Error('Target component not found before timeout.'), { code: 'timeout' });
  },
  scrollInfo: (_plugin, args) => readScrollInfo(state.engine, args),
  scrollTo: (_plugin, args) => scrollToTarget(state.engine, args),
  scrollToPercent: (_plugin, args) => scrollToTarget(state.engine, args),
  route: (plugin, args) => netRouteCtrl.add({ owner: plugin.id, pattern: args.pattern, method: args.method }),
  unroute: (plugin, args) => netRouteCtrl.remove({ owner: plugin.id, id: args.id }),
  routes: (plugin) => netRouteCtrl.list(plugin?.id === 'page' ? null : plugin.id),
  routeDecision: ({ owner, routeReqId, decision }) => {
    const resolve = pendingRouteDecisions.get(routeReqId);
    if (resolve) {
      pendingRouteDecisions.delete(routeReqId);
      resolve(decision);
    }
  },
  tabOpen: (plugin, args) => { const res = sideTabs.open({ owner: plugin.id, ...args }); updateTabsVisibility(); return res; },
  tabPost: (plugin, args) => sideTabs.postMessage({ owner: plugin.id, ...args }),
  tabSetTitle: (plugin, args) => sideTabs.setTitle({ owner: plugin.id, ...args }),
  tabClose: (plugin, args) => { const res = sideTabs.close({ owner: plugin.id, id: args.id }); updateTabsVisibility(); return res; },
  tabList: (plugin) => sideTabs.list(plugin?.id === 'page' ? null : plugin.id),
  overlayOpen: (plugin, args) => overlays.open({ owner: plugin.id, ...args }),
  overlayPost: (plugin, args) => overlays.postMessage({ owner: plugin.id, ...args }),
  overlayClose: (plugin, args) => overlays.close({ owner: plugin.id, id: args.id }),
  overlayList: (plugin) => overlays.list(plugin?.id === 'page' ? null : plugin.id),
  trackStart: (plugin, args) => labHighlights.action(plugin, { op: 'show', target: args.target, options: { label: true, ...(args.options ?? {}) } }),
  trackStop: (plugin, args) => labHighlights.action(plugin, { op: 'remove', id: args.id }),
  renderVariant: (_plugin, args = {}) => renderDeviceVariant({
    engine: state.engine,
    getDevice: () => state.settings,
    getEnvironment: () => ({ appearance: state.settings.dark ? 'dark' : 'light', dynamicType: state.settings.dynamicType, locale: state.settings.locale, region: state.settings.region, reduceMotion: !!state.settings.reduceMotion }),
    waitNextFrame: (ms = 3000) => new Promise((resolve) => {
      const timer = setTimeout(() => { off(); resolve(state.lastFrame); }, ms);
      const off = onFrameSignal(() => { clearTimeout(timer); off(); resolve(state.lastFrame); });
    }),
    captureImage: capturePluginImage,
    variant: args.variant ?? {},
    timeoutMs: args.timeoutMs,
  }),
  modifiedUpdate: () => updateAppModifiedBadge(),
  mock(plugin, args) {
    const res = netRules.panels.mocks.upsert(args ?? {});
    if (res.errors?.length) throw Object.assign(new Error(res.errors.map((e) => e.message).join(' ')), { code: 'bad-args' });
    trace.append(`extension "${plugin.name}": added/updated endpoint mock ${res.id}`);
    return { id: res.id };
  },
  unmock(plugin, args) {
    const removed = netRules.panels.mocks.remove(String(args?.id ?? ''));
    return { removed };
  },
  mocks() { return netRules.panels.mocks.list(); },
  modal(plugin, args = {}) {
    const entry = args.id ? pluginModals.get(String(args.id)) : null;
    if (args.op === 'open') {
      const modal = modalHost.open({
        title: args.title || plugin.name,
        size: args.size,
        html: args.html ?? '',
        label: `extension ${plugin.name}`,
        onMessage: (data) => pluginHost.emit(plugin.id, 'modal', { id: modal.id, type: 'message', data }),
        onClose: (reason) => { pluginModals.delete(modal.id); pluginHost.emit(plugin.id, 'modal', { id: modal.id, type: 'closed', reason }); },
      });
      pluginModals.set(modal.id, { modal, pluginId: plugin.id });
      return { id: modal.id };
    }
    if (!entry || entry.pluginId !== plugin.id) throw Object.assign(new Error('Modal closed or unknown.'), { code: 'not-found' });
    if (args.op === 'update') {
      if (args.title !== undefined) entry.modal.setTitle(args.title);
      if (args.size !== undefined) entry.modal.setSize(args.size);
      if (args.html !== undefined) entry.modal.setHtml(args.html);
      return { id: entry.modal.id };
    }
    if (args.op === 'post') { entry.modal.post(args.data); return { id: entry.modal.id }; }
    if (args.op === 'close') { entry.modal.close('code'); return { id: entry.modal.id }; }
    throw Object.assign(new Error(`Unknown modal operation: ${String(args.op)}`), { code: 'bad-args' });
  },
  async simctl(plugin, args = {}) {
    const cmd = String(args.command ?? '').trim();
    if (!cmd) throw Object.assign(new Error('simctl command is required.'), { code: 'bad-args' });
    const res = await runSimctl(cmd, simctlContext(null));
    return { stdout: res?.text ?? String(res ?? ''), stderr: res?.error ? String(res.error) : '', code: res?.error ? 1 : 0 };
  },
  highlight: labHighlights.action,
  frame() {
    const screen = $('ios-screen');
    const rect = screen?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 0, height: 0 };
    const geom = geometryFor(state.settings);
    return {
      screen: { left: rect.left, top: rect.top, width: rect.width, height: rect.height, logicalWidth: geom.width, logicalHeight: geom.height, scale: geom.scale },
      frame: state.realFrames ?? 0,
    };
  },
};

pluginHost = createPluginHost({
  getEngine: () => state.engine,
  getPackage: () => state.info?.bundleId ?? null,
  isRunning: () => state.running,
  captureImage: capturePluginImage,
  actions: pluginActions,
  onChange: (id) => {
    pluginsPanel?.changed(id);
    if (!pluginHost?.get?.(id)?.worker) {
      closePluginModals(id);
      labHighlights.closeOwner(id);
      netRouteCtrl.clearOwner(id);
      sideTabs.clearOwner(id);
      overlays.clearOwner(id);
      updateTabsVisibility();
      updateAppModifiedBadge();
    }
  },
  onStopped: (id) => {
    closePluginModals(id);
    labHighlights.closeOwner(id);
    netRouteCtrl.clearOwner(id);
    sideTabs.clearOwner(id);
    overlays.clearOwner(id);
    debuggerCtrl.clearOwner(id);
    state.engine?.methodHook?.({ op: 'clearOwner', owner: id }).catch(() => {});
    state.engine?.codeService?.('revertFile', { owner: id }).catch(() => {});
    updateTabsVisibility();
    updateAppModifiedBadge();
  },
});

pluginsPanel = createPluginsPanel({
  $,
  host: pluginHost,
  outputRoot: $('plugins-output'),
  toolbarRoot: $('plugin-toolbar'),
  modals: modalHost,
  onPower: (level) => { state.engine?.setPluginPower?.(level); },
});
// The extension store (plugins/extension-store.mjs): the examples of plugins.html#examples, added to the list above in one click (the panel's own save);
// opened from the top bar and from Controls › Extensions. Each addition is recorded in the trace.
const extensionStore = createExtensionStore({
  modals: modalHost,
  panel: {
    list: () => pluginsPanel.list(),
    open: (plugin, opener) => pluginsPanel.open(plugin, opener),
    save: (spec) => { const saved = pluginsPanel.save(spec); trace.append(`Extension store: added "${saved.plugin.name}"${saved.plugin.enabled ? '' : ' (off, to edit)'}`); return saved; },
  },
  onAdded: () => { const output = $('plugins-output'); if (output) output.open = true; },
});
for (const id of ['ext-store-open', 'pl-store']) $(id)?.addEventListener('click', (event) => extensionStore.open(event.currentTarget));

{
  const powerPoller = setInterval(() => {
    if (document.hidden || !pluginHost.runningCount || !state.engine?.pluginPowerStatus) return;
    state.engine.pluginPowerStatus().then((status) => {
      if (!status) return;
      pluginHost.setWorkerStats(status);
      pluginsPanel.showPowerStats(status);
    }, () => {});
  }, 2000);
  powerPoller?.unref?.();
}

{
  // Cross-origin isolation (COOP/COEP) toggle:
  // - Off by default on GitHub Pages (*.github.io) and static hosts without COI headers.
  // - Automatically active when served locally (serve-local.mjs / serve.mjs).
  // - Toggling ON registers ./coi-sw.js (COOP: same-origin + COEP: credentialless) and reloads; toggling OFF unregisters it and reloads.
  const COI_KEY = 'iosweb-coi-sw';
  const coiEl = $('vm-coi'), coiStatus = $('vm-coi-status');
  const isGhPages = /\.github\.io$/i.test(location.hostname);
  const canSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext;
  const findCoiReg = async () => {
    if (!canSw) return null;
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      return regs.find((r) => /coi-sw\.js(?:\?|$)/.test(r.active?.scriptURL || r.installing?.scriptURL || r.waiting?.scriptURL || '')) ?? null;
    } catch { return null; }
  };
  const refreshCoiUi = async () => {
    if (!coiEl || !coiStatus) return;
    const reg = await findCoiReg();
    const isolated = window.crossOriginIsolated === true;
    const swControls = !!(reg && navigator.serviceWorker.controller && /coi-sw\.js(?:\?|$)/.test(navigator.serviceWorker.controller.scriptURL || ''));
    if (isolated && !swControls) {
      coiEl.checked = true;
      coiEl.disabled = true;
      coiStatus.textContent = 'Active (provided by local server) — SharedArrayBuffer and parallel guest threads are available automatically.';
    } else if (isolated && swControls) {
      coiEl.checked = true;
      coiEl.disabled = false;
      coiStatus.textContent = 'Active (via coi-sw.js Service Worker) — SharedArrayBuffer and parallel guest threads are unlocked. Turn off to unregister and reload.';
    } else if (!canSw) {
      coiEl.checked = false;
      coiEl.disabled = true;
      coiStatus.textContent = 'Unavailable in this browser context (requires HTTPS/localhost with Service Workers, or a local server sending COOP/COEP headers such as node serve-local.mjs).';
    } else {
      coiEl.checked = false;
      coiEl.disabled = false;
      coiStatus.textContent = `Off${isGhPages ? ' (default on GitHub Pages)' : ''}. Background compiler Workers still run in parallel; turn on to enable COOP/COEP via coi-sw.js and unlock SharedArrayBuffer parallel guest threads (reloads the page).`;
    }
  };
  refreshCoiUi();
  coiEl?.addEventListener('change', async () => {
    if (!canSw) return;
    coiEl.disabled = true;
    try {
      if (coiEl.checked) {
        store.set(COI_KEY, true);
        if (coiStatus) coiStatus.textContent = 'Enabling Cross-origin isolation (registering coi-sw.js)…';
        const swUrl = new URL('./coi-sw.js?b=62b807821defaf0b886e7c499cf960196387a647', import.meta.url);
        const reg = await navigator.serviceWorker.register(swUrl.href, { scope: './' });
        const worker = reg.installing || reg.waiting || reg.active;
        if (worker && worker.state !== 'activated') {
          await new Promise((resolve) => {
            const done = () => resolve();
            worker.addEventListener('statechange', () => { if (worker.state === 'activated' || worker.state === 'redundant') done(); });
            setTimeout(done, 2500);
          });
        }
        location.reload();
      } else {
        store.set(COI_KEY, false);
        if (coiStatus) coiStatus.textContent = 'Disabling Cross-origin isolation (unregistering coi-sw.js)…';
        const reg = await findCoiReg();
        if (reg) await reg.unregister();
        location.reload();
      }
    } catch (error) {
      if (coiStatus) coiStatus.textContent = `Could not toggle Cross-origin isolation: ${error?.message ?? error}`;
      await refreshCoiUi();
    }
  });
}

window.iosLabPlugins = pluginHost;
// The system image warmed while the visitor chooses an app (engines/binary/sysimage-warm.mjs): once the page is idle, the libraries every app maps are fetched from the
// page's own origin into the Cache API the engine Worker reads (low priority, cancellable; nothing is held in the page). On by default (Controls › Execution ›
// Advanced, ?engine-query=syswarm=0 to keep it off); a Run stops it and the Worker waits for what is still in flight. Said in the trace.
let sysWarm = null, workerWarmStarted = false, workerWarmTimer = null;
const sysWarmQuery = new URLSearchParams(new URLSearchParams(location.search).get('engine-query') ?? '').get('syswarm');
const sysWarmOn = () => sysWarmQuery !== '0' && state.settings.systemImageWarm !== false && state.settings.engine === 'binary' && navigator.connection?.saveData !== true;
function startSysWarm() {
  if (sysWarm || workerWarmStarted || !sysWarmOn() || state.running || state.busy || state.opening) return;
  if (engines.binary?.worker && engines.binary.prewarmed) {
    workerWarmStarted = true;
    engines.binary.warmSystem({ config: state.settings.swiftuiConfig === 'debug' ? 'debug' : 'release', tcache: state.settings.systemTranslationCache !== false, systemImageManifest: systemImageManifestName() });
    return;
  }
  import('./engines/binary/sysimage-warm.mjs?b=62b807821defaf0b886e7c499cf960196387a647').then(({ createSystemImageWarm }) => {
    if (sysWarm || !sysWarmOn() || state.running || state.busy || state.opening) return;
    sysWarm = createSystemImageWarm({ base: new URL('./engines/binary/runtime/system-image/', import.meta.url).href, manifestName: systemImageManifestName(), onEvent: (line) => trace.append(line), paused: () => !!state.opening || state.busy });
    sysWarm.start({ config: state.settings.swiftuiConfig === 'debug' ? 'debug' : 'release', tcache: state.settings.systemTranslationCache !== false });
  }).catch((error) => trace.append(`system image warm-up not started: ${error?.message ?? error}`));
}
function stopSysWarm() {
  if (workerWarmTimer !== null) { clearTimeout(workerWarmTimer); workerWarmTimer = null; }
  engines.binary?.stopWarm?.();
  if (sysWarm) return sysWarm.stop();
  return { inFlight: [], text: workerWarmStarted ? 'warmed inside the prewarmed engine Worker' : sysWarmOn() ? 'not started (the page was not idle yet)' : `off (${sysWarmQuery === '0' ? '?engine-query=syswarm=0' : state.settings.systemImageWarm === false ? 'the setting' : navigator.connection?.saveData === true ? 'the browser asks to save data' : 'another engine'})` };
}
// The binary engine's Worker started while the visitor chooses an app (engine-api.mjs prewarm): its modules and the engine's runtime modules are fetched, compiled
// and evaluated once the page is idle, before the system image warm-up, so a Run does not wait for them (on a network about a second: some 170 small modules,
// one level of imports after the other). The next Run takes that Worker as the fresh one it would spawn, with the same URL (build and ?engine-query=). On by
// default; ?engine-query=prewarm=0 keeps it off, and a page whose ?engine-query= has a test hook that acts when the Worker loads (inject=) does not start it.
const engineQuery = new URLSearchParams(new URLSearchParams(location.search).get('engine-query') ?? '');
async function prewarmEngine() {
  const engine = engines.binary;
  if (engineQuery.get('prewarm') === '0' || engineQuery.has('inject') || state.settings.engine !== 'binary' || state.running || state.busy || engine.worker) return;
  try {
    const hl = headlessForLoad();
    if (hl) analysis.warm();
    const avail = await (state.availability ?? engine.available()); if (!avail?.ok || state.running || state.busy || engine.worker) return;
    await state.tabs; if (state.running || state.busy || engine.worker) return;
    const q = new URLSearchParams(engineQuery); if (state.pageBuild ?? state.build?.revision) q.set('b', state.pageBuild ?? state.build.revision);
    engine.urlSearch = q.toString() ? `?${q}` : '';   // the URL a Run gives it (run(): the same query and build)
    engine.prewarm({ systemImageManifest: systemImageManifestName(), headless: hl }); if (!hl) analysis.warm();   // and the analysis helper the open of an app starts with (analysis-client.mjs)
  } catch { /* the Run spawns it as before */ }
}
if (!fleet.instance) {
  const scheduleSysWarm = () => {
    if (workerWarmTimer !== null) clearTimeout(workerWarmTimer);
    workerWarmTimer = setTimeout(() => { workerWarmTimer = null; startSysWarm(); }, headlessForLoad() ? 100 : 1800);
  };
  const schedule = () => setTimeout(() => { prewarmEngine().finally(scheduleSysWarm); }, 0);
  if (headlessForLoad()) prewarmEngine().finally(scheduleSysWarm);
  else if (document.readyState === 'complete') schedule(); else addEventListener('load', schedule, { once: true });
}
let relayPollDelay = 5000, relayPollTimer = null;
const scheduleRelayPoll = (reset = false) => {
  if (relayPollTimer !== null) { clearTimeout(relayPollTimer); relayPollTimer = null; }
  if (reset) relayPollDelay = 5000;
  if (headlessForLoad() || relayOrigin || relayUserDisconnected) return;
  relayPollTimer = setTimeout(async () => {
    relayPollTimer = null;
    if (!document.hidden && !relayOrigin && !relayUserDisconnected) await tryAutoConnectRelay();
    if (!relayOrigin && !relayUserDisconnected) { relayPollDelay = Math.min(60000, relayPollDelay * 2); scheduleRelayPoll(false); }
  }, relayPollDelay);
};
if (!headlessForLoad()) tryAutoConnectRelay({ force: true }).finally(() => scheduleRelayPoll(true));
window.addEventListener('focus', () => { tryAutoConnectRelay({ force: true }).finally(() => scheduleRelayPoll(true)); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) tryAutoConnectRelay({ force: true }).finally(() => scheduleRelayPoll(true)); });
// Screen recorder for MCP `record_screen` (lazy-loaded on first start): paints from view.compositeCanvas(), handling headless mode transparently.
let rawScreenRecorder = null, recorderLoading = null;
const ensureScreenRecorder = () => {
  if (rawScreenRecorder) return Promise.resolve(rawScreenRecorder);
  return (recorderLoading ??= import('./lib/screen-recorder.js?b=62b807821defaf0b886e7c499cf960196387a647').then(({ createScreenRecorder }) => {
    rawScreenRecorder = createScreenRecorder({
      paint(canvas, { limit, fit } = {}) {
        if (!state.running || !state.lastFrame) throw Object.assign(new Error('No running app frame on screen to record.'), { code: 'no-frame' });
        const src = view.compositeCanvas();
        if (!src || !src.width || !src.height) throw Object.assign(new Error('No frame on screen yet.'), { code: 'no-frame' });
        if (!fit) {
          let w = src.width, h = src.height;
          if (Number.isFinite(limit) && limit > 0 && w > limit) { const r = limit / w; w = Math.max(2, Math.round(w * r)); h = Math.max(2, Math.round(h * r)); }
          canvas.width = w; canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
        return { width: canvas.width, height: canvas.height };
      },
      onEnd() {
        view.releaseComposite?.();
        restoreHeadlessAfterRecording();
      },
    });
    return rawScreenRecorder;
  }));
};
const mcpScreenRecorder = {
  async start(opts = {}) {
    if (!state.running) throw Object.assign(new Error('No app is running.'), { code: 'no-app' });
    const rec = await ensureScreenRecorder();
    if (headlessForLoad() && state.engine?.setHeadless) {
      recordingRestoresHeadless = true;
      try { await state.engine.setHeadless(false); await ensureRenderedFrame(); }
      catch (err) { restoreHeadlessAfterRecording(); throw err; }
    } else {
      await ensureRenderedFrame();
    }
    try { return rec.start(opts); }
    catch (err) { restoreHeadlessAfterRecording(); throw err; }
  },
  stop: () => (rawScreenRecorder ? rawScreenRecorder.stop() : Promise.resolve({ recording: false, active: false, frames: 0, elapsedMs: 0 })),
  status: () => (rawScreenRecorder ? rawScreenRecorder.status() : { recording: false, active: false, frames: 0, elapsedMs: 0 }),
  discard: () => rawScreenRecorder?.discard?.(),
};

// Controls › Extensions › MCP (mcp/mcp-panel.mjs): an MCP client on this machine uses this page through the local bridge; a page that is an extra virtual device (?fleet-instance) does not look for the bridge by itself
const mcpPanel = createMcpPanel({ $, autoWatch: !new URLSearchParams(location.search).has('fleet-instance'), lab: { state, view, trace, consolePanel, network, netRules, harReplay: harReplayPanel, recordScreen: mcpScreenRecorder, pluginHost, pluginsPanel, installedApps, openApp, goHome, relaunch, applySettings, renderPermissions, pushEnvironment, simctlDevice: simctlContext, debuggerCtrl, diagnosticsText: () => { renderDiagSummary(); return state.diagText; }, ensureRenderedFrame, onFrameSignal, headlessActive: () => headlessForLoad() } });
// The Devices tab and the stage's device switchers (lib/device-fleet-ui.js), the same in every instance's document
const fleetUI = fleet.init({ $, modalHost, view, screenPresets: DEVICES.map((d) => [d.id, `${d.name} · ${d.width} × ${d.height} pt`]) });
fleet.report({ settings: state.settings });
if (fleet.instance) { const keep = $('keep-app-data'); keep.disabled = true; keep.closest('label').title = 'An extra device keeps no app container between runs: its data never mixes with the Default device\'s'; trace.append(`device: ${fleet.label}, an extra virtual device of this page (its own engine, screen, logs and settings; app container and stored permission choices not kept)`); }
window.lab = Object.assign(window.lab || {}, { draggable: makeDraggable, dropTarget: installDropTarget });
window.iosLab = { fleet, fleetUI, netRules, harReplayPanel, adsPanel, appDataPanel, netRouteCtrl, sideTabs, overlays, debuggerCtrl, openLink, webViews, state, engines, view, imageBitmaps, toolDock, run, stop: stopEngine, openApp, launch, goHome, relaunch, geometryFor, SYSTEM_VERSION, consolePanel, trace, diagnostics, codePanel, network, installedApps, refreshInstalled, launchInstalled, removeInstalled, plugins: pluginHost, pluginsPanel, extensionStore, mcp: mcpPanel, ensureRenderedFrame, headlessActive: () => headlessForLoad() };
