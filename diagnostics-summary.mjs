// The text of Controls › Execution › Diagnostics summary: what the last run did and where it stopped, in one text the visitor copies and sends.
// It names nothing of the visitor's machine beyond the browser's name and version, and any host path that reaches it is cut (scrubPaths).

/** Any path of the machine that built or serves the lab (home directories, temporary folders) is cut from text shown to or copied by the visitor. */
export function scrubPaths(text) {
  return String(text ?? '')
    .replace(/\/(Users|home)\/[^/\s'"]+/g, '/$1/…')
    .replace(/\/(private\/)?var\/folders\/[^\s'"]+/g, '/var/folders/…')
    .replace(/[A-Za-z]:\\Users\\[^\\\s]+/g, 'C:\\Users\\…');
}

/** A stop on a missing data import (the engine names it "a data import nobody provides" / kind ...data...). */
export const isDataStop = (stop) => /data/i.test(stop?.kind ?? '') || /data (import|symbol)/i.test(stop?.message ?? '');

/** The browser's name and version only. */
export function browserName(nav = globalThis.navigator) {
  const brands = nav?.userAgentData?.brands?.filter((b) => !/Not.?A.?Brand|Chromium/i.test(b.brand)) ?? [];
  if (brands.length) return brands.map((b) => `${b.brand} ${b.version}`).join(', ');
  const ua = nav?.userAgent ?? '', m = /(Firefox|Edg|Chrome|Version)\/(\d+[.\d]*)/.exec(ua);
  return m ? `${m[1] === 'Version' ? 'Safari' : m[1] === 'Edg' ? 'Edge' : m[1]} ${m[2]}` : 'unknown browser';
}

/** { info (the App summary's analysis), report (the engine's last report), exit, reports (the 'diagnostics' events), settings, build (build-info.json or null), network (entries) } */
export function diagnosticsSummary({ rules = null, installed = null, info, report, exit, reports = [], settings, build, network = [], webViews = [], steadyMemory = null }) {
  const L = [], mib = (n) => `${((n ?? 0) / 1048576).toFixed(1)} MiB`, dg = report?.diagnostics ?? null;
  L.push(`iOS Browser Lab diagnostics summary · ${new Date().toISOString()}`);
  L.push(`lab build: ${build?.revision ? `${build.revision}${build.built ? ` (${build.built})` : ''}` : 'local (no build-info.json)'}; browser: ${browserName()}; engine: ${settings?.engine ?? '—'}; mode: ${dg?.mode ?? report?.mode ?? (settings?.tolerate === 'report' ? 'tolerant' : 'strict')}`);
  if (info) {
    const e = info.executable;
    L.push(`app: ${info.displayName ?? info.bundleDir ?? '—'}${info.shortVersion ? ` ${info.shortVersion}` : ''} (${info.bundleId ?? 'no bundle id'}); executable ${info.executableName ?? '—'}${e?.ok ? `; ${e.chosen}, ${e.platformName}, minos ${e.minOS}, SDK ${e.sdk}` : e?.error ? `; ${e.error}` : ''}${info.refusals?.length ? `; REFUSED: ${info.refusals.map((r) => r.code).join(', ')}` : ''}`);
  } else L.push('app: none open');
  if (installed) L.push(`installed app: ${installed.bundleId}${installed.version ? ` ${installed.version}` : ''}, installed ${String(installed.installedAt).slice(0, 10)}${installed.updatedAt && installed.updatedAt !== installed.installedAt ? `, updated ${String(installed.updatedAt).slice(0, 10)}` : ''}`);
  if (!report && !exit) { L.push('run: none yet'); L.push(...webViews); return scrubPaths(L.join('\n')); }
  if (report?.toleratedNotes?.length) L.push(`answers the frameworks tolerated, as notes (${report.toleratedNotes.length}; not Apple's behavior): ${report.toleratedNotes.slice(0, 20).join('; ')}${report.toleratedNotes.length > 20 ? '; …' : ''}`);
  if (dg) {
    L.push(`platform (main image): ${dg.platform ? `${dg.platform.name}, minimum OS ${dg.platform.minos}, SDK ${dg.platform.sdk}` : 'unknown'}`);
    const c = dg.libraryCounts ?? {};
    L.push(`libraries: ${c.system ?? 0} from the system image, ${c.lab ?? 0} the lab's, ${c.bundleLoaded ?? 0} from the bundle, ${c.alias ?? 0} served by an alias, ${c.missingSystem ?? 0} missing system, ${c.bundleMissing ?? 0} missing in the bundle, ${c.failed ?? 0} failed, ${c.weakMissing ?? 0} weak and missing`);
    for (const l of (dg.libraries ?? []).filter((x) => !/^(lab|present|in bundle, loaded)/.test(x.state))) L.push(`  ${l.library}: ${l.state}${l.unresolved ? `; ${l.unresolved} unresolved` : ''}`);
    L.push(`unresolved imports: ${dg.unresolvedTotal ?? 0}${dg.unresolved?.length ? ` (${dg.unresolved.map((u) => `${u.library} ${u.count}`).join(', ')})` : ''}`);
    // the engine's per-kind inventory of what is missing, when it sends one (functions, DATA symbols, classes...): counts per kind, then per library
    const inv = dg.inventory ?? dg.unresolvedByKind ?? null;
    if (inv && typeof inv === 'object') {
      const count = (v) => (Array.isArray(v) ? v.length : typeof v === 'number' ? v : typeof v?.count === 'number' ? v.count : null);
      const kinds = (inv.byKind ?? inv.kinds ?? inv);
      const parts = Object.entries(kinds).filter(([, v]) => count(v) !== null).map(([k, v]) => `${count(v)} ${k}`);
      if (parts.length) L.push(`missing by kind: ${parts.join(', ')}`);
      const data = kinds.data ?? kinds.dataSymbols ?? null;
      if (Array.isArray(data) && data.length) L.push(`  missing DATA symbols (both modes fault on the first read): ${data.slice(0, 16).map((d) => (typeof d === 'string' ? d : `${d.symbol ?? d.name} (${d.library ?? '?'})`)).join('; ')}${data.length > 16 ? '; …' : ''}`);
      for (const l of inv.byLibrary ?? []) L.push(`  ${l.library}: ${Object.entries(l.kinds ?? l).filter(([k, v]) => k !== 'library' && typeof v === 'number').map(([k, v]) => `${v} ${k}`).join(', ')}`);
    }
    if (dg.tolerantClasses?.length) L.push(`tolerant: missing classes bound nil (${dg.tolerantClasses.length}): ${dg.tolerantClasses.slice(0, 16).map((t) => `${t.symbol} (${t.library})`).join('; ')}`);
    if (dg.missingHits?.length) L.push(`missing functions called (first ${dg.missingHits.length}, in order): ${dg.missingHits.slice(0, 24).map((h) => `${h.symbol} (${h.library})${h.caller ? ` from ${h.caller}` : ''}`).join('; ')}`);
    L.push(`tolerant stubs that ran: ${dg.tolerantStubs?.length ? `${dg.tolerantStubs.length} functions, ${dg.tolerantStubCalls} answers: ${dg.tolerantStubs.slice(0, 30).map((t) => `${t.symbol} (${t.library}) x${t.count}`).join('; ')}` : 'none'}`);
    if (dg.stop) L.push(`stopped at: ${dg.stop.kind}${dg.stop.symbol ? ` ${dg.stop.symbol}` : ''}${dg.stop.library ? ` from ${dg.stop.library}` : ''}: ${dg.stop.message}`);
    if (dg.stop && isDataStop(dg.stop)) L.push('note: the run stopped on a missing DATA symbol (a variable or constant, not a function). Tolerant mode cannot help with data imports: there is no neutral value for an arbitrary object, so the first read faults in both modes. The library that defines it is what is missing.');
    if (dg.stop?.cause) L.push(`cause: ${dg.stop.cause}`);
  }
  if (exit) L.push(`end: ${exit.reason}${exit.code !== undefined && exit.code !== null ? ` (status ${exit.code})` : ''}${exit.message ? `: ${exit.message}` : ''}${exit.where ? ` at ${exit.where}` : ''}`);
  const unsupported = reports.flatMap((r) => r.unsupported ?? []);
  if (unsupported.length) L.push(`unsupported (${unsupported.length}): ${unsupported.slice(0, 20).map((u) => `[${u.kind}] ${u.name}${u.library ? ` (${u.library})` : ''}`).join('; ')}`);
  if (report) {
    const t = report.timings ?? {}, m = report.memory, s = report.stats ?? {};
    L.push(`guest clock: ${report.clock ?? 'host'}${report.clock === 'hybrid' ? ' (device time while the app works, real time while every thread waits)' : ''}`);
    L.push(`timings: dependencies ${Math.round(t.fetchMs ?? 0)} ms, load ${Math.round(t.loadMs ?? 0)} ms, first frame ${report.ui?.firstFrameMs ? `${Math.round(report.ui.firstFrameMs)} ms` : 'none'}, run ${Math.round(t.runMs ?? 0)} ms; ${report.instructions ?? 0} instructions; tier ${report.tier ?? '—'}${report.tierReason ? ` (${report.tierReason})` : ''}; SwiftUI ${report.swiftuiConfig ?? '—'}`);
    if (steadyMemory) L.push(`memory steady state: guest mapped ${mib(steadyMemory.first.mapped)} / guest heap live ${mib(steadyMemory.first.heapLive)} at the first frame; ${mib(steadyMemory.steady.mapped)} / ${mib(steadyMemory.steady.heapLive)} ${(steadyMemory.afterMs / 1000).toFixed(1)} s later (what the Worker can read; the browser's footprint, with V8 garbage and WebAssembly code, is larger and is measured from outside by tools/chrome-memory.mjs --idle 30; see macho/NOTES-FOR-LAB-UI.md)`);
    if (m) L.push(`memory: ${m.kind}; ${mib(m.sizeBytes)} grown, ${mib(m.mappedBytes)} mapped, guest heap ${mib(m.heapLiveBytes)} live / ${mib(m.heapPeakBytes)} peak${m.jsHeapUsed ? `; JS heap ${mib(m.jsHeapUsed)}` : ''}`);
    L.push(`system image: ${s.networkFiles ?? 0} files from the network (${mib(s.transferBytes)} transferred, ${mib(s.networkBytes)} uncompressed), ${s.cacheFiles ?? 0} from the cache; ${s.syncFetches?.length ?? 0} fetched while running${s.fallbacks?.length ? `; fallbacks: ${s.fallbacks.slice(0, 4).join('; ')}` : ''}`);
    L.push(`browser features: ${Object.entries(report.features ?? {}).map(([k, v]) => `${k} ${v ? 'yes' : 'no'}`).join(', ')}`);
  }
  if (rules && (rules.mocks.length || rules.blocks.length)) {
    const hits = (key, name) => network.filter((e) => e[key] === name).length;
    if (rules.mocks.length) L.push(`endpoint mocks active (answered by the lab, not sent): ${rules.mocks.map((n) => `"${n}" ${hits('mockedBy', n)} hits`).join('; ')}`);
    if (rules.blocks.length) L.push(`blocked calls active (not made): ${rules.blocks.map((n) => `"${n}" ${hits('blockedBy', n)} hits`).join('; ')}`);
  }
  const failed = network.filter((e) => e.error);
  if (report || exit) L.push(...webViews);
  if (network.some((e) => !e.socket && !e.webView)) L.push(`not observable through the browser's fetch (URLSession): redirects are followed by the browser (${network.filter((e) => e.redirected).length} seen; intermediate status and Location are not visible); Set-Cookie and the browser's cookie jar (cookies are neither sent nor stored for the app: credentials omitted); the browser's own login dialog (never shown; a 401 reaches the app); server trust / TLS details (the browser's, not reported)`);
  const sockets = network.filter((e) => e.socket);
  L.push(`network: ${network.length} requests${sockets.length ? ` (${sockets.length} socket traffic: BSD sockets over the same transport, DNS and refused cases included)` : ''}${failed.length ? `, ${failed.length} failed (${failed.slice(0, 6).map((e) => `${e.method} ${e.url}: ${e.error}`).join('; ')})` : ''}`);
  return scrubPaths(L.join('\n'));
}
