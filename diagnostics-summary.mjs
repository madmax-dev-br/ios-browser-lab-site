// The text of Controls › Execution › Diagnostics summary: what the last run did and where it stopped, in one text the visitor copies and sends.
// It names nothing of the visitor's machine beyond the browser's name and version, and any host path that reaches it is cut (scrubPaths).

import { swiftRuntimeOfImage, swiftRuntimeLine } from './swift-runtime.mjs?b=d445ba88747b05749ac418043a442eed13c1e3d9';

/** What an end message adds to the stop it repeats (the last line the app wrote to stderr before abort(), as the Worker appends it):
 *  printed after 'as in "stopped at" above', so the reason of an uncaught exception is never hidden. */
export function exitExtra(exitMessage, stopMessage) {
  const m = String(exitMessage ?? ''), s = String(stopMessage ?? ''); if (!s || m === s) return '';
  const rest = (m.startsWith(s) ? m.slice(s.length) : m.match(/ \(last stderr: [\s\S]*\)$/)?.[0] ?? '').trim();
  return rest ? `, plus ${rest}` : '';
}

/** Any path of the machine that built or serves the lab (home directories, temporary folders) is cut from text shown to or copied by the visitor. */
export function scrubPaths(text) {
  return String(text ?? '')
    .replace(/\/(Users|home)\/[^/\s'"]+/g, '/$1/…')
    .replace(/\/(private\/)?var\/folders\/[^\s'"]+/g, '/var/folders/…')
    .replace(/[A-Za-z]:\\Users\\[^\\\s]+/g, 'C:\\Users\\…');
}

/** A stop on a missing data import (the engine names it "a data import nobody provides" / kind ...data...). */
export const isDataStop = (stop) => /data/i.test(stop?.kind ?? '') || /data (import|symbol)/i.test(stop?.message ?? '');

/** One line of a JS stack as `at fn (module.mjs:line:col)`: the site's address and any path of the machine are cut, the module name and line are kept. */
/** The summary without the app's identity, for pasting somewhere public: its display name, CFBundleName, bundle id, executable name and bundle directory name (and any path component equal to one of them) become <app>. */
export function withoutIdentity(text, info, extra = []) {
  const names = new Set(); const add = (v) => { if (typeof v === 'string' && v.trim().length >= 2) { names.add(v.trim()); if (v.endsWith('.app')) names.add(v.slice(0, -4)); } };
  for (const n of extra) add(n); add(info?.displayName); add(info?.bundleName); add(info?.bundleId); add(info?.executableName); add(info?.bundleDir); add(info?.name);
  let out = String(text ?? ''); const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const n of [...names].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`(?<![A-Za-z0-9_])${esc(n)}(?![A-Za-z0-9_])`, 'g'), '<app>');
  return out;
}
/** Any module URL in a text cut to `file.mjs:line:col` (the site's address and path never show). */
export function shortUrls(text) { return String(text ?? '').split('\n').map((l) => shortStack(l, true)).join('\n'); }
export function shortStack(line, keepIndent = false) {
  return (keepIndent ? String(line) : String(line).trim()).replace(/\(?(?:https?|file|blob):\/\/[^\s)]*?([^/\s)?:]+\.(?:mjs|js))(?:\?[^\s):]*)?(:\d+(?::\d+)?)\)?/g, (m, f, pos) => (m.startsWith('(') ? `(${f}${pos})` : `${f}${pos}`));
}
/** The browser's name and version only. */
export function browserName(nav = globalThis.navigator) {
  const brands = nav?.userAgentData?.brands?.filter((b) => !/Not.?A.?Brand|Chromium/i.test(b.brand)) ?? [];
  if (brands.length) return brands.map((b) => `${b.brand} ${b.version}`).join(', ');
  const ua = nav?.userAgent ?? '', m = /(Firefox|Edg|Chrome|Version)\/(\d+[.\d]*)/.exec(ua);
  return m ? `${m[1] === 'Version' ? 'Safari' : m[1] === 'Edg' ? 'Edge' : m[1]} ${m[2]}` : 'unknown browser';
}

/** { info (the App summary's analysis), report (the engine's last report), exit, reports (the 'diagnostics' events), settings, build (build-info.json or null), network (entries) } */
/** Names of the app's own images (embedded frameworks, its executable) that the identity-free copy must not show: from the import analysis and the libraries the bundle links. */
export function bundleImageNames({ importAnalysis = null, info = null } = {}) {
  return [...(importAnalysis?.images ?? []).filter((i) => i.inBundle).map((i) => i.image), ...(info?.linkedLibraries ?? []).filter((l) => l.origin === 'in the app bundle').map((l) => l.short ?? l.name)].filter(Boolean);
}
/** The "what this app imports that the lab does not provide" section, from the Worker's analysis made before the run (macho launch.js analyzeImports): totals per library, the first names per kind. */
export function importAnalysisLines(a, { limit = 12 } = {}) {
  if (!a) return [];
  if (a.skipped) return [`what the app imports that the lab does not provide: not analysed before the run (${a.skipped})`];
  const L = [`what the app imports that the lab does not provide (found before the run, no guest code run, ${a.memo ? `the analysis of an earlier run of this build over the same app files, read in ${a.readMs} ms` : `${a.ms} ms`}; strict mode stops at the first one used): ${a.total} in the app's own images`];
  for (const img of a.images ?? []) {
    L.push(`  ${img.image}${img.inBundle ? '' : ' (a system image)'}: ${img.total}`);
    for (const l of img.libraries) {
      const c = l.counts ?? {}, parts = [['functions', l.functions, c.functions], ['data', l.data, c.data], ['classes', l.classes, c.classes]].filter(([, v]) => v?.length).map(([k, v, n]) => `${n ?? v.length} ${k} (${v.slice(0, limit).join(' ')}${(n ?? v.length) > limit ? ' ...' : ''})`);
      L.push(`    ${l.library}: ${parts.join('; ')}`);
      for (const r of l.reasons ?? []) L.push(`      ${r.id}: ${r.count} (${r.names.slice(0, limit).join(' ')}${r.count > limit ? ' ...' : ''}) — ${r.reason}`);   // libSystem: why each function is missing
    }
  }
  for (const line of a.instructionLines ?? []) L.push(line);   // the instructions of the app's own code the engine does not execute (macho/insn-scan.js), found in the same pass
  return L;
}
/**
 * The first lines of the summary: what the run did and, when it stopped, WHAT stopped it, WHERE, what the mode has to do with it and which stops are likely next (the rest of the summary is the evidence).
 * Built only from what the engine and the page reported: a part that cannot be named from them is left out, never guessed.
 */
export function headlineLines({ dg, failure, exit, reports = [], settings, report, importAnalysis }) {
  const stop = dg?.stop ?? null, mode = dg?.mode ?? report?.mode ?? (settings?.tolerate === 'report' ? 'tolerant' : 'strict');
  const msg = stop?.message ?? failure?.detail ?? exit?.message ?? '';
  const stopped = !!(stop || failure || (exit && exit.reason !== 'exit' && exit.reason !== 'stopped'));
  const stubs = dg?.tolerantStubs ?? [], L = [];
  if (!stopped) {
    if (!exit) return L;
    if (exit.reason === 'stopped') return [`RESULT: stopped by the user${stubs.length ? `; ${stubs.length} missing functions had been answered zero/nil in tolerant mode (named below)` : ''}`];
    L.push(`RESULT: the app ran to its end (${exit.code !== undefined && exit.code !== null ? `exit status ${exit.code}` : 'no status'}) in ${mode} mode`);
    if (stubs.length || dg?.tolerantClasses?.length) L.push(`  tolerant mode answered for what the lab lacks: ${stubs.length} functions (${dg.tolerantStubCalls ?? '?'} calls), ${dg.tolerantClasses?.length ?? 0} classes bound nil; each is named below ("tolerant stubs that ran"), none of those answers is Apple's behavior`);
    return L;
  }
  // WHAT
  const calledAt = /unresolved symbol (\S+) from (.+?) called at (.+?)(?: \(through|$)/.exec(msg), dataRead = /the address is the unresolved symbol (\S+) from (\S+?)(?: \(|$)/.exec(msg);
  const sym = stop?.symbol ?? calledAt?.[1] ?? dataRead?.[1] ?? null, lib = stop?.library ?? calledAt?.[2] ?? dataRead?.[2] ?? null, flat = lib === 'flat namespace' || lib === 'flat';
  const libState = (dg?.libraries ?? []).find((l) => l.library === lib), libMissing = !!libState && /^missing/.test(libState.state) && !/weak/.test(libState.state);
  let what, tolerant, kindNote = null;
  if (dataRead || isDataStop(stop)) {
    what = `the app read ${sym ?? 'a data symbol'}${lib ? ` from ${lib}` : ''}, a variable or constant nobody provides${libMissing ? `; the library itself is not in the lab (${libState.unresolved ?? '?'} unresolved imports from it)` : ''}`;
    tolerant = 'tolerant mode cannot help with a data import (there is no neutral value to read): the stop is the same in both modes';
    kindNote = 'missing data symbol';
  } else if (calledAt || stop?.kind === 'macho-unresolved') {
    what = `the app called ${sym ?? 'a function'}${flat ? ', which no library provides (a flat-namespace import with no library named)' : lib ? (libMissing ? `, from ${lib}, a library the lab does not have` : `, which ${lib} does not provide`) : ''}`;
    tolerant = mode === 'tolerant' ? 'tolerant mode was on, but it answers only functions imported lazily by name' : 'tolerant mode (Controls › Execution › Errors and limits) would answer zero/nil for this call and go on, naming each answer in the report';
    kindNote = 'missing function';
  } else if (/instruction/.test(msg) && /not implemented|not supported|unsupported/.test(msg)) {
    what = `the app reached an instruction the engine does not run: ${msg.split(/; the last|; last/)[0].replace(/^ARM64 interpreter: /, '').slice(0, 220)}`;
    tolerant = 'tolerant mode does not apply: an instruction has no neutral answer';
    kindNote = 'unsupported instruction';
  } else if (/segmentation fault|bad free|trap|abort|signal|BRK/i.test(`${stop?.kind ?? ''} ${msg}`)) {
    what = `the app crashed: ${msg.split(/; (?:the address|last lab functions)/)[0].replace(/^ARM64 native code: /, '').slice(0, 220)}`;
    tolerant = 'the mode does not change a crash in the app\'s own code';
    kindNote = 'crash';
  } else what = failure?.sentence ?? `${exit?.reason ?? 'the run'}${msg ? `: ${msg.split('\n')[0].slice(0, 200)}` : ''}`;
  L.push(`RESULT: STOPPED (${mode} mode${kindNote ? `; ${kindNote}` : ''}): ${what}`);
  // WHERE
  const pc = /\(pc (.+?), x30 /.exec(msg)?.[1] ?? /instruction 0x[0-9a-f]+ at (\S+ \([^)]*\))/.exec(msg)?.[1] ?? calledAt?.[3] ?? null;
  const phase = failure?.phase?.replace(/ \(.*/, '') ?? null;
  if (pc || phase) L.push(`  where: ${pc ? `${/^unresolved|called/.test(what) ? 'called from ' : ''}${pc}` : ''}${pc && phase ? '; ' : ''}${phase ? `phase: ${failure.phase}` : ''}`);
  if (tolerant) L.push(`  the mode: ${tolerant}`);
  // NEXT
  const by = new Map(); for (const r of reports ?? []) for (const u of r.unsupported ?? []) if (u.kind === 'symbol' && Array.isArray(u.symbols) && u.library) { const e = by.get(u.library) ?? by.set(u.library, new Set()).get(u.library); for (const x of u.symbols) e.add(x); }
  if (sym) for (const e of by.values()) e.delete(sym);
  const total = [...by.values()].reduce((a, e) => a + e.size, 0);
  if (total) {
    const cut = (x) => (x.length > 56 ? `${x.slice(0, 55)}…` : x), parts = []; let shown = 0;
    for (const [library, set] of [...by.entries()].sort((a, b) => b[1].size - a[1].size)) { if (shown >= 4) break; const names = [...set].sort().slice(0, 4 - shown); shown += names.length; parts.push(`${library}${by.size > 1 || !/flat/.test(library) ? ` (${set.size})` : ''}: ${names.map(cut).join(' ')}`); }
    L.push(`  next likely stops: ${total} more symbols the stopped image imports and nobody provides; strict mode stops at each where it is first used. First ${shown}: ${parts.join('; ')}${total > shown ? ` … +${total - shown} more (all listed below)` : ''}`);
  } else if (importAnalysis && !importAnalysis.skipped) L.push(`  next likely stops: none found from the imports (the analysis before the run found ${importAnalysis.total} unresolved imports in the app's own images${importAnalysis.total ? ', all named below' : ''}); a stop that is not a missing import cannot be predicted`);
  else L.push('  next likely stops: not known (no import analysis for this run)');
  { const n = importAnalysis?.instructions?.found ?? 0, lines = importAnalysis?.instructionLines ?? [];   // the instruction scan: unexecuted instructions stop the run in both modes
    const real = lines.filter((l) => /^    /.test(l)).length;
    if (real) L.push(`  next likely stops (instructions): ${lines[0].replace(/^instructions the engine does not execute \(found before the run[^)]*\): /, '')} instructions in the app's own code the engine does not execute (they stop the run in both modes where they are reached; listed below)`);
    else if (importAnalysis?.instructions && n === 0) L.push('  next likely stops (instructions): none (every instruction of the app\'s own code decodes)'); }
  return L;
}
export function diagnosticsSummary({ rules = null, installed = null, info, report, exit, reports = [], settings, build, network = [], webViews = [], steadyMemory = null, failure = null, traceTail = [], imageFiles = null, swiftcore = null, swiftLoaded = null, sysfwEvents = [], importAnalysis = null, storedNotes = [] }) {
  const L = [], mib = (n) => `${((n ?? 0) / 1048576).toFixed(1)} MiB`, dg = report?.diagnostics ?? null;
  L.push(`iOS Browser Lab diagnostics summary · ${new Date().toISOString()}`);
  { const h = headlineLines({ dg, failure, exit, reports, settings, report, importAnalysis }); if (h.length) L.push(...h); }
  L.push(`lab build: ${build?.revision ? `${build.revision}${build.built ? ` (${build.built})` : ''}` : 'local (no build-info.json)'}; browser: ${browserName()}; engine: ${settings?.engine ?? '—'}; mode: ${dg?.mode ?? report?.mode ?? (settings?.tolerate === 'report' ? 'tolerant' : 'strict')}`);
  L.push(`engine settings: mode ${dg?.mode ?? report?.mode ?? (settings?.tolerate === 'report' ? 'tolerant' : 'strict')}; guest clock ${report?.clock ?? settings?.clock ?? 'hybrid'}; SwiftUI image ${report?.swiftuiConfig ?? settings?.swiftuiConfig ?? 'release'}; translation cache ${settings?.translationCache === false ? 'off' : 'on'}; keep app data ${settings?.keepContainer === false ? 'off' : 'on'}; detailed crash report ${settings?.faultReport === true ? 'on' : 'off'}`);
  if (sysfwEvents.length) {   // the system frameworks front's host: documented-unavailable answers and what the system would end the app for
    const un = sysfwEvents.filter((e) => e.kind === 'unavailable'), by = new Map(); for (const e of un) by.set(e.text, (by.get(e.text) ?? 0) + 1);
    if (un.length) L.push(`system frameworks: ${un.length} calls of APIs the lab gives no working form (${un.filter((e) => e.mode === 'tolerant').length} answered neutral zero/nil in tolerant mode, ${un.filter((e) => e.mode !== 'tolerant').length} strict): ${[...by.entries()].slice(0, 12).map(([t, n]) => `${t} x${n}`).join('; ')}${by.size > 12 ? '; …' : ''}`);
    for (const e of sysfwEvents.filter((x) => x.kind === 'report').slice(0, 12)) L.push(`  system frameworks report ${e.report ?? ''}: ${JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => !['kind', 'report'].includes(k)))).slice(0, 200)}`);
    for (const e of sysfwEvents.filter((x) => x.kind === 'terminated')) L.push(`  the system would end the app: ${e.text}`);
  }
  { const rt = swiftLoaded ?? swiftRuntimeOfImage(swiftcore); if (rt) L.push(swiftRuntimeLine(rt, { fromRun: !!swiftLoaded, choice: swiftcore?.choice })); }
  if (storedNotes.length) L.push(`stored data and build: ${storedNotes.slice(0, 8).map((l) => l.replace(/^\S+\s+/, '')).join(' | ')}`);
  if (failure) {
    L.push(`FAILED: ${failure.sentence}`);
    L.push(`  phase: ${failure.phase}${failure.kind ? `; kind: ${failure.kind}` : ''}${failure.image ? `; image: ${failure.image}` : ''}${failure.where ? `; at ${failure.where}` : ''}`);
    if (failure.step) L.push(`  last Worker step: ${failure.step}`);
    if (failure.detail && !(dg?.stop?.message && failure.detail.includes(dg.stop.message.slice(0, 80)))) L.push(`  stopped at: ${shortUrls(failure.detail).split('\n').slice(0, 12).join('\n         ')}`);   // the engine's own stop is printed once, below, with its report
    if (failure.stack && !/^APKError:/.test(String(failure.stack))) L.push(`  JS stack (internal error):\n${String(failure.stack).split('\n').slice(0, 16).map((l) => `    ${shortStack(l)}`).join('\n')}`);
  }
  if (info) {
    const e = info.executable;
    L.push(`app: ${info.displayName ?? info.bundleDir ?? '—'}${info.shortVersion ? ` ${info.shortVersion}` : ''} (${info.bundleId ?? 'no bundle id'}); executable ${info.executableName ?? '—'}${e?.ok ? `; ${e.chosen}, ${e.platformName}, minos ${e.minOS}, SDK ${e.sdk}` : e?.error ? `; ${e.error}` : ''}${info.refusals?.length ? `; REFUSED: ${info.refusals.map((r) => r.code).join(', ')}` : ''}`);
  } else L.push('app: none open');
  if (installed) L.push(`installed app: ${installed.bundleId}${installed.version ? ` ${installed.version}` : ''}, installed ${String(installed.installedAt).slice(0, 10)}${installed.updatedAt && installed.updatedAt !== installed.installedAt ? `, updated ${String(installed.updatedAt).slice(0, 10)}` : ''}`);
  if (info?.linkedLibraries?.length && (!report?.diagnostics?.libraries)) {   // the libraries the app links, from the page's own reading of the bundle (the engine's report was not produced or is incomplete)
    const kind = (l) => (l.origin === 'in the app bundle' ? 'embedded' : /libSystem/.test(l.name) ? "system, the lab's own libSystem" : imageFiles ? (imageFiles.has(l.name) ? 'system, the lab has it' : 'system, the lab LACKS it') : 'system');
    L.push(`libraries linked (${info.linkedLibraries.length}, from the bundle): ${info.linkedLibraries.map((l) => `${l.short} [${kind(l)}${l.kind && l.kind !== 'load' ? `, ${l.kind}` : ''}${l.undefinedSymbols ? `, ${l.undefinedSymbols} undefined symbols` : ''}]`).join('; ')}`);
  }
  L.push(...importAnalysisLines(importAnalysis));
  if (!report && !exit) { L.push('run: none yet'); L.push(...webViews); tail(L, traceTail); return scrubPaths(L.join('\n')); }
  if (report?.toleratedNotes?.length) L.push(`answers the frameworks tolerated, as notes (${report.toleratedNotes.length}; not Apple's behavior): ${report.toleratedNotes.slice(0, 20).join('; ')}${report.toleratedNotes.length > 20 ? '; …' : ''}`);
  if (dg) {
    L.push(`platform (main image): ${dg.platform ? `${dg.platform.name}, minimum OS ${dg.platform.minos}, SDK ${dg.platform.sdk}` : 'unknown'}`);
    const c = dg.libraryCounts ?? {};
    L.push(`libraries: ${c.system ?? 0} from the system image, ${c.lab ?? 0} the lab's, ${c.bundleLoaded ?? 0} from the bundle, ${c.alias ?? 0} served by an alias, ${c.missingSystem ?? 0} missing system, ${c.bundleMissing ?? 0} missing in the bundle, ${c.failed ?? 0} failed, ${c.weakMissing ?? 0} weak and missing`);
    for (const l of (dg.libraries ?? []).filter((x) => !/^(lab|present|in bundle, loaded)/.test(x.state))) L.push(`  ${l.library}: ${l.state}${l.unresolved ? `; ${l.unresolved} unresolved` : ''}`);
    L.push(`unresolved imports: ${dg.unresolvedTotal ?? 0}${dg.unresolved?.length ? ` (${dg.unresolved.map((u) => `${u.library} ${u.count}`).join(', ')})` : ''}`);
    // what the stopped image imports and nobody provides, per library, whole (deduplicated, capped): one copied summary tells a front the set it must provide, not only the symbol the run stopped on
    { const by = new Map(); for (const r of reports ?? []) for (const u of r.unsupported ?? []) if (u.kind === 'symbol' && Array.isArray(u.symbols) && u.library) { const e = by.get(u.library) ?? by.set(u.library, new Set()).get(u.library); for (const x of u.symbols) e.add(x); }
      if (by.size) {
        const total = [...by.values()].reduce((a, e) => a + e.size, 0), libs = [...by.entries()].sort((a, b) => b[1].size - a[1].size), CAP = 40, LIBS = 12;
        L.push(`next likely stops: ${total} unresolved symbols the stopped image imports, in ${by.size} librar${by.size === 1 ? 'y' : 'ies'} (each stops the run by name where it is first used; strict mode)`);
        for (const [lib, set] of libs.slice(0, LIBS)) { const names = [...set].sort(); L.push(`  ${lib} (${names.length}): ${names.slice(0, CAP).join(' ')}${names.length > CAP ? ` … +${names.length - CAP} more` : ''}`); }
        if (libs.length > LIBS) L.push(`  … ${libs.length - LIBS} more libraries (${libs.slice(LIBS).reduce((a, [, e]) => a + e.size, 0)} symbols)`);
      } }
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
    for (const line of dg.threadLines ?? []) L.push(line);   // every thread when the run ended without the app choosing to: state, what it waits for, where (macho/provenance.js threadsReport)
    for (const line of dg.provenance?.lines ?? []) L.push(line);   // a fault or a trap: the function, the code before it, the frames, the initializer that ran (macho/provenance.js)
    { const fr = dg.stop?.faultReport;   // the engine's detailed crash report (a debug setting, off by default): plain text, kept whole
      if (fr?.text) { L.push(`detailed crash report (${fr.captured ?? 'engine'}${fr.thread !== undefined ? `, thread ${fr.thread}` : ''}; the registers, the app's memory at each pointer register, every thread, the heap history: the app's own data in words of memory):`); for (const line of String(fr.text).split('\n')) L.push(`  ${line}`); }
      else if (settings?.faultReport === true && dg.stop) L.push('detailed crash report: on, but this stop is not a crash the engine reports on (a segmentation fault, bad free, trap or signal)'); }
  }
  if (exit) L.push(`end: ${exit.reason}${exit.code !== undefined && exit.code !== null ? ` (status ${exit.code})` : ''}${exit.message ? `: ${dg?.stop?.message && exit.message.includes(dg.stop.message.slice(0, 80)) ? `as in "stopped at" above${exitExtra(exit.message, dg.stop.message)}` : exit.message}` : ''}${exit.where ? ` at ${exit.where}` : ''}`);
  const unsupported = reports.flatMap((r) => r.unsupported ?? []).filter((u) => !(dg?.stop?.message && u.kind !== 'symbol' && String(u.name ?? '').includes(dg.stop.message.slice(0, 80))));   // an instruction stop is printed once, as the stop
  if (unsupported.length) L.push(`unsupported (${unsupported.length}): ${unsupported.slice(0, 20).map((u) => `[${u.kind}] ${u.name}${u.library ? ` (${u.library})` : ''}`).join('; ')}`);
  if (report) {
    const t = report.timings ?? {}, m = report.memory, s = report.stats ?? {};
    if (report.tcache?.rejected) L.push(`translation cache: REJECTED (${report.tcache.rejected}); the run translated without it`);
    L.push(`guest clock: ${report.clock ?? 'host'}${report.clock === 'hybrid' ? ' (device time while the app works, real time while every thread waits)' : ''}`);
    L.push(`timings: dependencies ${Math.round(t.fetchMs ?? 0)} ms, load ${Math.round(t.loadMs ?? 0)} ms, first frame ${report.ui?.firstFrameMs ? `${Math.round(report.ui.firstFrameMs)} ms` : 'none'}, run ${Math.round(t.runMs ?? 0)} ms; ${report.instructions ?? 0} instructions; tier ${report.tier ?? '—'}${report.tierReason ? ` (${report.tierReason})` : ''}; SwiftUI ${report.swiftuiConfig ?? '—'}`);
    if (steadyMemory) L.push(`memory steady state: guest mapped ${mib(steadyMemory.first.mapped)} / guest heap live ${mib(steadyMemory.first.heapLive)} at the first frame; ${mib(steadyMemory.steady.mapped)} / ${mib(steadyMemory.steady.heapLive)} ${(steadyMemory.afterMs / 1000).toFixed(1)} s later (what the Worker can read; the browser's footprint, with V8 garbage and WebAssembly code, is larger and is measured from outside by tools/chrome-memory.mjs --idle 30; see macho/NOTES-FOR-LAB-UI.md)`);
    if (m) L.push(`memory: ${m.kind}; ${mib(m.sizeBytes)} grown, ${mib(m.mappedBytes)} mapped, guest heap ${mib(m.heapLiveBytes)} live / ${mib(m.heapPeakBytes)} peak${m.jsHeapUsed ? `; JS heap ${mib(m.jsHeapUsed)}` : ''}`);
    L.push(`system image: ${s.networkFiles ?? 0} files from the network (${mib(s.transferBytes)} transferred, ${mib(s.networkBytes)} uncompressed), ${s.cacheFiles ?? 0} from the cache; ${s.syncFetches?.length ?? 0} fetched while running${s.fallbacks?.length ? `; fallbacks: ${s.fallbacks.slice(0, 4).join('; ')}` : ''}`);
    const f = report.appFiles; if (f && (f.releasedBytes || f.expanded || f.preloaded)) L.push(`app files: ${mib(f.releasedBytes)} released after mapping (${f.releasedImages} images); read again afterwards: ${f.rereads} (${mib(f.bytesReread)}); expanded on demand: ${f.expanded} (${mib(f.bytesExpanded)})${f.preloaded ? `; ${f.preloaded} (${mib(f.bytesPreloaded)}) taken from the copies the page kept from an earlier Run of this app (no inflate)` : ''}`);
    { const d = report.deviceIdentity; if (d) { const gib = (n) => `${+(n / 1073741824).toFixed(2)} GiB`; L.push(`device identity (the same for every app): iOS ${d.osVersion} (${d.osBuild}), ${d.machine}, ${d.cpuCount} CPUs, memory ${gib(d.memoryBytes)}, app memory limit (appMemoryLimitBytes) ${gib(d.appMemoryLimitBytes)} (${d.appMemoryLimitBytes} bytes), page size ${d.pageSize}, disk ${gib(d.diskBytes)} (${gib(d.diskFreeBytes)} free)`); } }
    const ev = report.pageEvents; if (ev && (ev.background || ev.foreground || ev.memoryWarning || ev.contentSizeCategory || ev.openURL || ev.notDelivered?.length)) L.push(`device events sent to the app: background ${ev.background}, foreground ${ev.foreground}${ev.scenePhase ? ` (${ev.scenePhase} as SwiftUI scenePhase)` : ''}, memory warnings ${ev.memoryWarning}, Dynamic Type changes ${ev.contentSizeCategory}${ev.openURL ? `, links opened ${ev.openURL}` : ''}${ev.notDelivered?.length ? `; NOT delivered (the app's main loop takes no such event): ${ev.notDelivered.join(', ')}` : ''}`);
    if (report.refused?.length) L.push(`refused by name (${report.refused.length}): ${report.refused.slice(0, 12).join('; ')}${report.refused.length > 12 ? '; …' : ''}`);
    if (report.sysctlMisses?.length) L.push(`sysctl keys not answered (ENOENT): ${report.sysctlMisses.slice(0, 12).join(', ')}${report.sysctlMisses.length > 12 ? ', …' : ''}`);
    { const d = report.diagnostics; if (d) L.push(`tolerated and named: ${d.tolerantStubs?.length ?? 0} functions answered zero/nil (${d.tolerantStubCalls ?? 0} calls), ${d.tolerantClasses?.length ?? 0} missing classes bound nil, ${d.ignoredClasses?.length ?? 0} classes ignored for a missing superclass, ${report.toleratedNotes?.length ?? 0} framework notes`); }
    L.push(`browser features: ${Object.entries(report.features ?? {}).map(([k, v]) => `${k} ${v ? 'yes' : 'no'}`).join(', ')}`);
  }
  if (rules && (rules.mocks.length || rules.blocks.length)) {
    const hits = (key, name) => network.filter((e) => e[key] === name).length;
    if (rules.mocks.length) L.push(`endpoint mocks active (answered by the lab, not sent): ${rules.mocks.map((n) => `"${n}" ${hits('mockedBy', n)} hits`).join('; ')}`);
    if (rules.blocks.length) L.push(`blocked calls active (not made): ${rules.blocks.map((n) => `"${n}" ${hits('blockedBy', n)} hits`).join('; ')}`);
  }
  if (rules?.redirects?.length) L.push(`redirect hosts active (the app saw its own URL): ${rules.redirects.join('; ')}`);
  const failed = network.filter((e) => e.error);
  if (report || exit) L.push(...webViews);
  if (network.some((e) => !e.socket && !e.webView && !e.ws)) L.push(`not observable through the browser's fetch (URLSession): redirects are followed by the browser (${network.filter((e) => e.redirected).length} seen; intermediate status and Location are not visible); Set-Cookie and the browser's cookie jar (cookies are neither sent nor stored for the app: credentials omitted); the browser's own login dialog (never shown; a 401 reaches the app); server trust / TLS details (the browser's, not reported)`);
  { const wss = network.filter((e) => e.ws); if (wss.length) L.push(`WebSockets: ${wss.length} (${wss.filter((e) => e.status === 101).length} opened, ${wss.filter((e) => e.error).length} failed); a browser cannot carry: request headers (only subprotocols), the app's cookies, ping and pong frames (sendPing fails by name), close codes other than 1000 and 3000-4999, maximumMessageSize, the reason of a failure before the handshake${wss.some((e) => /headers a browser does not send/.test(e.note ?? '')) ? '; this run set headers that were not sent' : ''}`); }
  const sockets = network.filter((e) => e.socket);
  L.push(`network: ${network.length} requests${sockets.length ? ` (${sockets.length} socket traffic: BSD sockets over the same transport, DNS and refused cases included)` : ''}${failed.length ? `, ${failed.length} failed (${failed.slice(0, 6).map((e) => `${e.method} ${e.url}: ${e.error}`).join('; ')})` : ''}`);
  tail(L, traceTail);
  return scrubPaths(L.join('\n'));
}
/** The execution log's tail, without the lines that repeat the sections above ("report: ..." lines, the FAILED line, the summary-updated line). */
function tail(L, traceTail) {
  const keep = traceTail.filter((l) => !/^\S+\s+(report:|FAILED \(|diagnostics summary updated|exit: |unsupported \[|dyld: (mapped |\S+: \d+ rebases))/.test(l)).slice(-14);
  if (keep.length || traceTail.length) L.push(`execution log, last ${keep.length} lines${keep.length < traceTail.length ? ` (the ${traceTail.length - keep.length} lines that repeat this summary left out)` : ''}:${keep.length ? `\n${keep.map((l) => `  ${l}`).join('\n')}` : ''}`);
}
