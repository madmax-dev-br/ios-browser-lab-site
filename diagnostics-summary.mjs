// The text of Controls › Execution › Diagnostics summary: what the last run did and where it stopped, in one text the visitor copies and sends.
// It names nothing of the visitor's machine beyond the browser's name and version, and any host path that reaches it is cut (scrubPaths).

import { swiftRuntimeOfImage, swiftRuntimeLine } from './swift-runtime.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { stallSentence, stallLines, stallThreadLines } from './engine-api.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { shortSymbol, shortSwiftNamesIn } from './swift-names.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { thrownPriorityLine, thrownSectionLines } from './thrown-errors.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { memorySectionLines } from './memory-section.mjs?b=62b807821defaf0b886e7c499cf960196387a647';
import { networkConditionSummaryLine } from './lib/network-conditions.js?b=62b807821defaf0b886e7c499cf960196387a647';
import { harReplaySummaryLines } from './lib/har-replay.js?b=62b807821defaf0b886e7c499cf960196387a647';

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
  const out = String(text ?? ''); const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sorted = [...names].sort((a, b) => b.length - a.length);
  // the section headings ("== App ==") are the lab's own words, never the app's: they stay as they are
  return out.split('\n').map((line) => (/^== .+ ==$/.test(line) ? line : sorted.reduce((l, n) => l.replace(new RegExp(`(?<![A-Za-z0-9_])${esc(n)}(?![A-Za-z0-9_])`, 'g'), '<app>'), line))).join('\n');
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
/** Names of the app's own images, including images first mapped after launch. */
export function bundleImageNames({ report = null, importAnalysis = null, info = null } = {}) {
  return [...new Set([
    ...(report?.appImageNames ?? []),
    ...(importAnalysis?.images ?? []).filter((i) => i.inBundle).map((i) => i.image),
    ...(info?.linkedLibraries ?? []).filter((l) => l.origin === 'in the app bundle').map((l) => l.short ?? l.name),
  ].filter(Boolean).map(libShort))];
}
/** The "what this app imports that the lab does not provide" section, from the Worker's analysis made before the run (macho launch.js analyzeImports): totals per library, the first names per kind. */
export function importAnalysisLines(a, { limit = 12, instructions = true } = {}) {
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
  if (a.weakNullTotal) {   // weak imports nobody provides: dyld binds them NULL, so they are not unresolved imports and strict mode never stops at them by name
    L.push(`weak imports bound NULL (nobody provides them; dyld leaves a missing weak import NULL, and the device reports iOS 27.2, so the app's availability checks pass: a function is a crash when called, data reads NULL): ${a.weakNullTotal} in the app's own images`);
    for (const img of a.weakNull ?? []) {
      L.push(`  ${img.image}: ${img.total}`);
      for (const l of img.libraries ?? []) {
        const c = l.counts ?? {}, parts = [['functions (crash if called)', l.functions, c.functions], ['data (read as NULL)', l.data, c.data], ['classes (nil)', l.classes, c.classes]].filter(([, v]) => v?.length).map(([k, v, n]) => `${n ?? v.length} ${k} (${v.slice(0, limit).join(' ')}${(n ?? v.length) > limit ? ' ...' : ''})`);
        L.push(`    ${l.library}: ${parts.join('; ')}`);
        if (l.how) L.push(`      ${l.example}: ${l.how}`);   // how the first one was looked up: ordinal, load command, file, slice, export source, re-exports, symbol tables
      }
    }
  }
  if (instructions) for (const line of a.instructionLines ?? []) L.push(line);   // the instructions of the app's own code the engine does not execute (macho/insn-scan.js), found in the same pass
  return L;
}
/** The weak imports bound NULL (importAnalysis.weakNull), flat: { total, per: [{ library, count }], names: [{ name, library, kind }] } with functions first (they crash when called). */
export function weakNullSummary(importAnalysis) {
  const per = new Map(), fns = [], rest = [];
  for (const img of importAnalysis?.weakNull ?? []) for (const l of img.libraries ?? []) {
    const c = l.counts ?? {}, n = (c.functions ?? l.functions?.length ?? 0) + (c.data ?? l.data?.length ?? 0) + (c.classes ?? l.classes?.length ?? 0);
    per.set(l.library, (per.get(l.library) ?? 0) + n);
    for (const x of l.functions ?? []) fns.push({ name: x, library: l.library, kind: 'function' });
    for (const x of l.data ?? []) rest.push({ name: x, library: l.library, kind: 'data' });
    for (const x of l.classes ?? []) rest.push({ name: x, library: l.library, kind: 'class' });
  }
  const total = importAnalysis?.weakNullTotal ?? [...per.values()].reduce((a, n) => a + n, 0);
  return { total, per: [...per].map(([library, count]) => ({ library, count })).sort((a, b) => b.count - a.count), names: [...fns, ...rest] };
}
/** A message cut at `boundary` and to `cap` characters, except its crash message ("crash message: ..." of an abort: the uncaught exception's name and reason), which is kept whole up to 1000 characters. */
function cutKeepingCrash(text, cap, boundary) {
  const t = String(text), i = t.indexOf('crash message: ');
  if (i < 0) return t.split(boundary)[0].slice(0, cap);
  const head = t.slice(0, i).split(boundary)[0].replace(/[;\s]+$/, '').slice(0, cap);
  const crash = t.slice(i).split(boundary)[0], shown = crash.length > 1000 ? `${crash.slice(0, 999)}…` : crash;
  return head ? `${head}; ${shown}` : shown;
}
/** The sections of the summary, in their order: each starts with a heading line "== <title> ==" (plain text: the summary is pasted in chats and issues); an empty section is left out.
 *  The Android lab's report starts its block the same way ("== Summary =="). */
export const SECTIONS = Object.freeze({
  priority: 'PRIORITY',
  result: 'RESULT',
  stop: 'Stop details',
  time: 'Where the time went',
  next: 'Next likely stops',
  thrown: 'Thrown errors',
  tolerated: 'Tolerated, approximated and refused',
  app: 'App',
  run: 'Run',
  memory: 'Guest memory',
  lab: 'Lab and environment',
  imports: 'What the app imports that the lab lacks',
  libraries: 'Libraries',
  threads: 'Threads',
  crash: 'Detailed crash report',
  browser: 'Browser features',
  icons: 'Icons',
  log: 'Execution log',
});
/** The RESULT section's limit: with the title line it fits the first screen of a screenshot together with the start of Stop details. */
export const RESULT_MAX_LINES = 12;
const TITLES = new Set(Object.values(SECTIONS));
/** A summary text split back into its first line and its sections ({ title, body }), for the page's modal: only the known headings split, so no line of the evidence can. */
export function diagnosticsSections(text) {
  const lines = String(text ?? '').split('\n'), out = { head: [], sections: [] }; let cur = null;
  for (const line of lines) {
    const m = /^== (.+) ==$/.exec(line);
    if (m && TITLES.has(m[1])) { cur = { title: m[1], lines: [] }; out.sections.push(cur); continue; }
    (cur ? cur.lines : out.head).push(line);
  }
  for (const s of out.sections) { while (s.lines.length && s.lines.at(-1) === '') s.lines.pop(); s.body = s.lines.join('\n'); delete s.lines; }
  while (out.head.length && out.head.at(-1) === '') out.head.pop();
  return { head: out.head.join('\n'), sections: out.sections };
}
/** What the stopped image imports and nobody provides, per library (the 'diagnostics' events' unsupported symbols), deduplicated. */
function missingByLibrary(reports) {
  const by = new Map(); for (const r of reports ?? []) for (const u of r.unsupported ?? []) if (u.kind === 'symbol' && Array.isArray(u.symbols) && u.library) { const e = by.get(u.library) ?? by.set(u.library, new Set()).get(u.library); for (const x of u.symbols) e.add(x); }
  return by;
}
/** The symbol and library a stop names (from the engine's stop, or its message). */
function stopSymbol(dg, failure, exit) {
  const stop = dg?.stop ?? null, msg = stop?.message ?? failure?.detail ?? exit?.message ?? '';
  const calledAt = /unresolved symbol (\S+) from (.+?) called at (.+?)(?: \(through|$)/.exec(msg), dataRead = /the address is the unresolved symbol (\S+) from (\S+?)(?: \(|$)/.exec(msg);
  return { msg, calledAt, dataRead, sym: stop?.symbol ?? calledAt?.[1] ?? dataRead?.[1] ?? null, lib: stop?.library ?? calledAt?.[2] ?? dataRead?.[2] ?? null };
}
/**
 * The RESULT section: what the run did and, when it stopped, WHAT stopped it, WHERE, what the mode has to do with it, and a short pointer to the next likely stops (listed whole in their own section).
 * Built only from what the engine and the page reported: a part that cannot be named from them is left out, never guessed.
 */
export function headlineLines({ dg, failure, exit, reports = [], settings, report, importAnalysis }) {
  const stop = dg?.stop ?? null, mode = dg?.mode ?? report?.mode ?? (settings?.tolerate === 'report' ? 'tolerant' : 'strict');
  const stopped = !!(stop || failure || (exit && exit.reason !== 'exit' && exit.reason !== 'stopped'));
  const stubs = dg?.tolerantStubs ?? [], L = [];
  if (!stopped) {
    if (!exit) return L;
    if (exit.reason === 'stopped') return stoppedLines({ dg, report, exit, stubs });
    L.push(`RESULT: the app ran to its end (${exit.code !== undefined && exit.code !== null ? `exit status ${exit.code}` : 'no status'}) in ${mode} mode`);
    if (stubs.length || dg?.tolerantClasses?.length) L.push(`  tolerant mode answered for what the lab lacks: ${stubs.length} functions (${dg.tolerantStubCalls ?? '?'} calls), ${dg.tolerantClasses?.length ?? 0} classes bound nil; each is named under "${SECTIONS.tolerated}" ("tolerant stubs that ran"), none of those answers is Apple's behavior`);
    return L;
  }
  // WHAT
  const { msg, calledAt, dataRead, sym, lib } = stopSymbol(dg, failure, exit), flat = lib === 'flat namespace' || lib === 'flat';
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
    what = `the app reached an instruction the engine does not run: ${cutKeepingCrash(msg.replace(/^ARM64 interpreter: /, ''), 220, /; the last|; last/)}`;
    tolerant = 'tolerant mode does not apply: an instruction has no neutral answer';
    kindNote = 'unsupported instruction';
  } else if (/segmentation fault|bad free|trap|abort|signal|BRK/i.test(`${stop?.kind ?? ''} ${msg}`)) {
    what = `the app crashed: ${cutKeepingCrash(msg.replace(/^ARM64 native code: /, ''), 220, /; (?:the address|last lab functions)/)}`;
    tolerant = 'the mode does not change a crash in the app\'s own code';
    kindNote = 'crash';
  } else what = failure?.sentence ?? `${exit?.reason ?? 'the run'}${msg ? `: ${cutKeepingCrash(msg, 200, /\n/)}` : ''}`;
  L.push(`RESULT: STOPPED (${mode} mode${kindNote ? `; ${kindNote}` : ''}): ${what}`);
  // WHERE, and the stopped thread's top frames
  const pc = /\(pc (.+?), x30 /.exec(msg)?.[1] ?? /instruction 0x[0-9a-f]+ at (\S+ \([^)]*\))/.exec(msg)?.[1] ?? calledAt?.[3] ?? null;
  const phase = failure?.phase?.replace(/ \(.*/, '') ?? null, stack = stoppedStack(dg, msg);
  const whereText = `${pc ? `${/^unresolved|called/.test(what) ? 'called from ' : ''}${pc}` : ''}${pc && phase ? '; ' : ''}${phase ? `phase: ${failure.phase}` : ''}`;
  const cause = likelyCause(dg), rest = [];
  if (cause) rest.push(`  likely cause: ${cause}`);
  rest.push(...nilLookupLines(report, msg, kindNote));
  if (tolerant) rest.push(`  the mode: ${tolerant}`);
  const next = nextPointer({ reports, sym, importAnalysis }); rest.push(next);
  const room = Math.min(8, RESULT_MAX_LINES - 1 - L.length - 1 - rest.length);   // the title line, the RESULT line(s), the where line, the rest
  if (stack && room > 0) {
    const shown = stack.frames.slice(0, room), more = stack.frames.length - shown.length;
    L.push(`  where: ${whereText ? `${whereText}; ` : ''}top frames of the ${stack.thread}${stack.skipped ? ` (${stack.skipped} frames of the lab's abort/throw/terminate path left out)` : ''}${more > 0 ? `, ${shown.length} of ${stack.frames.length}` : ''}:`);
    for (const f of shown) L.push(`    ${f}`);
  } else if (whereText) L.push(`  where: ${whereText}`);
  L.push(...rest);
  return L;
}
/** The asset lookups by name that answered nil just before a crash (UIKit's report of every UIImage/UIColor lookup that returned nil, with its reason): a force-unwrapped nil
 * image is a common cause of a Swift "Unexpectedly found nil". The last few, newest last; empty when the run did not crash or no lookup answered nil. */
export function nilLookupLines(report, msg = '', kindNote = null) {
  const a = report?.assetLookups; if (!a?.nil || !a.last?.length) return [];
  const unwrap = /Unexpectedly found nil/.test(msg);
  if (!unwrap && kindNote !== 'crash' && !/fatal error|abort|SIGABRT/i.test(msg)) return [];
  const shown = a.last.slice(unwrap ? -3 : -2);
  const one = (d) => `${/UIColor/.test(d.api ?? '') ? 'UIColor' : 'UIImage'} named "${d.name}" in ${d.bundle}${d.traits ? ` (traits ${d.traits})` : ''}: ${d.reason}`;
  return [`  last nil lookups before the ${unwrap ? 'unwrap' : 'crash'} (${a.nil} in the run, newest last): ${shown.map(one).join(' | ')}`];
}
/** The expensive API that took most of a run (the engine's accounting, macho/api-accounts.js): at least half of all the instructions, finished and still running. Null otherwise. */
export function dominantApiCall(apiCalls, minShare = 0.5) {
  const total = apiCalls?.total, apis = (apiCalls?.apis ?? []).filter((a) => a.span !== false);
  if (!total || !apis.length) return null;
  const top = apis.reduce((a, b) => (b.instructionsWithOpen > a.instructionsWithOpen ? b : a));
  if (!(top.instructionsWithOpen >= minShare * total)) return null;
  const run = top.inProgress?.[0], detail = run?.detail || top.groups?.[0]?.detail || '';
  return { api: top.api, percent: Math.round((1000 * top.instructionsWithOpen) / total) / 10, calls: top.calls, running: top.inProgress?.length ?? 0, detail };
}
/** The RESULT of a run the user stopped (Stop, or Home, which sends the app to the background and then stops it): busy or idle and where the instructions went (the engine's CPU
 *  profile, macho/profile.js), whether a frame was ever presented, and the main thread's state and top frames (macho/provenance.js threadsReport). Only what the engine and the page reported. */
function stoppedLines({ dg, report, exit, stubs }) {
  const last = report?.pageEvents?.last, home = last?.source === 'home' && last.phase === 'background', p = dg?.profile, top = p?.functions?.[0], L = [];
  const total = p?.instructions ?? report?.instructions ?? exit?.steps ?? null;
  const how = home ? `stopped by Home (the app was sent to the background by the Home action itself${last.msBeforeEnd !== undefined ? `, ${last.msBeforeEnd} ms before the run ended` : ''}${last.delivered ? '' : '; not delivered: the app had no main loop taking it'}, then stopped)` : 'stopped by the user';
  // wall time and rate: the run's own time (report timings, else the exit's), the translated share from the tier's executed counter
  const runMs = report?.timings?.runMs ?? exit?.timings?.runMs ?? exit?.wallMs ?? null, executed = report?.counters?.executed;
  // the recent rate (the engine's last seconds, macho/stall.js recentRate) before the run's average, when the engine sent it
  const recent = dg?.recent, now = recent ? `now ${(recent.rate / 1e6).toFixed(1)} M/s over the last ${Math.round(recent.ms / 1000)} s; ` : '', stall = dg?.stall?.stalled ? dg.stall : null;
  const rate = total && runMs > 0 ? ` in ${(runMs / 1000).toFixed(1)} s (${now}${(total / runMs / 1000).toFixed(1)} M/s${now ? ' on average' : ''}; ${typeof executed === 'number' && total ? `${Math.min(100, Math.round((100 * executed) / total))}% translated` : 'translated share unknown'})` : total ? ' (run time unknown)' : '';
  const busy = p?.samples && top ? `busy: ${total} instructions${rate}, mostly in ${top.function} (${top.percent}%)` : p ? `idle: ${total ?? '?'} instructions in all, no thread ran a whole profile interval (${p.interval} instructions)` : null;
  if (exit?.terminated && !dg) {   // the Worker did not answer Stop and was terminated: no report; its last heartbeat says where it was (engine-api.mjs)
    L.push(`RESULT: ${how}; ${exit.stall ? stallSentence(exit.stall) : 'the engine Worker did not answer within the grace period'}; it was terminated, so the engine sent no report`);
    for (const line of stallLines(exit.stall).slice(0, RESULT_MAX_LINES - 2)) L.push(`  ${line}`);
    if (!exit.stall?.beat) L.push('  no heartbeat arrived from this Worker (it sent none before it went silent, or it is an older copy of the engine)');
    return L;
  }
  // a stall: no guest thread can make progress while the main thread waits (macho/stall.js): said first, with the chain of waits from the main thread, never "busy"
  if (stall) L.push(`RESULT: ${how}; DEADLOCK/STALL: no thread can run (${stall.reason}); ${total ?? '?'} instructions${rate}`);
  else L.push(`RESULT: ${how}${busy ? `; ${busy}` : ''}`);
  const dom = stall ? null : dominantApiCall(dg?.apiCalls);
  if (dom) L.push(`  most of the work is in one API: ${dom.api}, ${dom.percent}% of the instructions (${dom.calls} call${dom.calls === 1 ? '' : 's'}${dom.running ? `, ${dom.running} still running at the stop` : ''}${dom.detail ? `; ${dom.detail}` : ''})`);
  const ui = report?.ui;
  if (ui && !ui.frames) L.push('  first frame: none (the app never presented a frame)');
  else if (ui?.frames) L.push(`  frames presented: ${ui.frames}${ui.firstFrameMs !== null && ui.firstFrameMs !== undefined ? ` (the first after ${Math.round(ui.firstFrameMs)} ms)` : ''}`);
  if (!home && last?.phase === 'background') L.push(`  the app was in the background at the stop (${last.source === 'visibility' ? 'the tab was hidden' : 'sent by the page'}${last.msBeforeEnd !== undefined ? ` ${(last.msBeforeEnd / 1000).toFixed(1)} s before the end` : ''}); a backgrounded app presents no frames`);
  if (stall) {
    const chain = stall.chain.slice(0, 4), more = stall.chain.length - chain.length;
    chain.forEach((c, i) => L.push(i ? `    -> ${c}` : `  wait-for chain (the main thread has waited ${((stall.mainWaitMs ?? 0) / 1000).toFixed(1)} s): ${c}`));
    if (more > 0) L[L.length - 1] += ` (${more} more under "${SECTIONS.threads}")`;
  }
  const busiest = stall ? null : p?.threads?.[0];
  if (busiest && p.samples && busiest.thread !== 'main thread') L.push(`  busiest thread: ${busiest.thread} (${busiest.instructions} instructions)`);
  const tail = [];
  if (dg?.profileLines?.length || dg?.apiLines?.length) tail.push(`  where the time went: the top functions, call stacks and expensive calls are under "${SECTIONS.time}"`);
  if (stubs.length) tail.push(`  ${stubs.length} missing functions had been answered zero/nil in tolerant mode (named under "${SECTIONS.tolerated}")`);
  const main = (dg?.threads ?? []).find((t) => t.main);
  if (main) {
    let frames = [...(main.pc ? [`pc ${main.pc}`] : []), ...(main.lr ? [`lr ${main.lr}`] : []), ...(main.frames ?? [])];
    frames = frames.filter((f, i) => !(i > 0 && /^lr /.test(f) && frames[i + 1] && f.slice(3) === frames[i + 1].replace(/^#\d+ /, '')));
    const room = Math.max(0, RESULT_MAX_LINES - 1 - L.length - 1 - tail.length), shown = frames.slice(0, room);
    L.push(`  main thread: ${main.state}${main.what && !stall ? ` on ${main.what}` : ''}; ${main.steps} instructions${shown.length ? `; top frames${shown.length < frames.length ? ` (${shown.length} of ${frames.length})` : ''}:` : ''}`);
    for (const f of shown) L.push(`    ${f}`);
  } else if (dg) L.push(`  main thread: not reported (the engine sent no threads for this stop)`);
  L.push(...tail);
  return L;
}
/** The frames of the thread that stopped, from the fault or trap report or from the threads report, without the leading frames of the lab's own abort/throw/terminate path,
 *  so the first frame is the app or library code that raised or faulted. Null when the engine sent no frames. */
const UNWIND = /(?:\(lab\)|abort|throw|terminate|raise|pthread_kill|_Unwind_|__cxa_|end_catch|InstallExceptionHandling|[Ee]xception_?[Pp]reprocess|uncaught|__assert_rtn)/;
/** A frame of a function that throws an exception (matched on the symbol text only): the frames after the innermost one are the raiser and its callers; the frames before it are unwinding and terminate handling. */
const THROW = /(?:\b_*objc_exception_(?:re)?throw\b|\b_*cxa_(?:re)?throw\b)/;
export function stoppedStack(dg, msg = '') {
  let thread = null, frames = null; const pv = dg?.provenance;
  if (pv?.frames?.length) { thread = pv.thread ?? 'thread that stopped'; frames = pv.frames; }
  else {
    const list = dg?.threads ?? [], at = /called from (\S+ \([^)]*\))/.exec(msg)?.[1] ?? /called at (\S+ \([^)]*\))/.exec(msg)?.[1] ?? null;
    const own = (t) => [t.pc, t.lr, ...(t.frames ?? [])].filter(Boolean);
    const busy = list.filter((t) => !/^(waiting|done)$/.test(t.state ?? ''));
    const tid = dg?.stop?.threadId;
    const faulting = tid === undefined ? null : list.find(x => x.tid === tid);
    const t = faulting ?? (at && list.find((x) => own(x).some((f) => f.includes(at)))) ?? (busy.length === 1 ? busy[0] : null) ?? list.find((x) => x.main) ?? null;
    if (t) {
      thread = t.main ? 'main thread' : `thread ${t.tid}${t.name ? ` "${t.name}"` : ''}`;
      const caller = faulting ? dg.stop.caller : null;
      frames = [...(t.pc ? [`pc ${t.pc}`] : []), ...(caller ? [`at ${caller}`] : t.lr ? [`lr ${t.lr}`] : []), ...(t.frames ?? [])];
    }
  }
  if (!frames?.length) return null;
  frames = frames.filter((f, i) => !(i > 0 && /^lr /.test(f) && frames[i + 1] && f.slice(3) === frames[i + 1].replace(/^#\d+ /, '')));   // an lr that is the next frame
  let skipped = 0;
  const at = frames.findIndex((f) => THROW.test(f));
  if (at >= 0 && at < frames.length - 1) { skipped = at + 1; while (skipped < frames.length - 1 && THROW.test(frames[skipped])) skipped++; }   // the innermost throw frame (and the throw frames just outside it): what follows is the raiser, then its callers
  else while (skipped < frames.length - 1 && UNWIND.test(frames[skipped])) skipped++;
  return { thread, frames: frames.slice(skipped), skipped };
}
/** The one cause the engine named, when it named one: the origin of a NULL (a slot bound for a missing symbol), a certain cause of the fault, or the stop's own cause. */
function likelyCause(dg) {
  const pv = dg?.provenance, certain = pv?.causes?.find((c) => c.certain);
  return pv?.named ?? (certain ? `${certain.how}${certain.symbol ? ` (${certain.symbol} of ${certain.library}: ${certain.why})` : ''}` : null) ?? dg?.stop?.cause ?? null;
}
/** The Objective-C selectors the app's own images send that no loaded library implements (importAnalysis.selectors, macho/dyld.js missingSelectors): `cap` of them as "-name" text. */
function selectorNames(importAnalysis, cap) {
  const sel = importAnalysis?.selectors; if (!sel?.total) return { total: 0, names: [] };
  return { total: sel.total, names: (sel.list ?? []).slice(0, cap).map((x) => x.name) };
}
const SELECTOR_NOTE = 'each stops the run as an unrecognized selector where it is sent; one behind respondsToSelector:, or answered by forwarding or a method added at run time, never stops';
/** One line: how many stops are likely next, pointing at their section. */
function nextPointer({ reports, sym, importAnalysis }) {
  const by = missingByLibrary(reports); if (sym) for (const e of by.values()) e.delete(sym);
  const total = [...by.values()].reduce((a, e) => a + e.size, 0), parts = [];
  if (total) parts.push(`${total} more symbols the stopped image imports and nobody provides (${[...by.entries()].filter(([, e]) => e.size).sort((a, b) => b[1].size - a[1].size).slice(0, 4).map(([l, e]) => `${l} ${e.size}`).join(', ')}${by.size > 4 ? ', …' : ''})`);
  else if (importAnalysis && !importAnalysis.skipped) parts.push(weakNullSummary(importAnalysis).total ? 'no unresolved import' : 'none found from the imports');
  else parts.push('not known from the imports (no import analysis for this run)');
  { const w = weakNullSummary(importAnalysis); if (w.total) parts.push(`${w.total} weak imports bound NULL (a call to a function crashes: the device's OS passes the availability checks)`); }
  { const lines = importAnalysis?.instructionLines ?? [], real = lines.filter((l) => /^    /.test(l)).length;
    if (real) parts.push(`${importAnalysis?.instructions?.found ?? real} instructions in the app's own code the engine does not execute (they stop the run in both modes where they are reached)`);
    else if (importAnalysis?.instructions && (importAnalysis.instructions.found ?? 0) === 0) parts.push('no instruction the engine does not execute (every instruction of the app\'s own code decodes)'); }
  { const sel = selectorNames(importAnalysis, 0); if (sel.total) parts.push(`${sel.total} Objective-C selectors the app sends that no loaded library implements`); }
  return `  next likely stops: ${parts.join('; ')}; see "${SECTIONS.next}"`;
}
/** What the stopped image imports and nobody provides, per library, without the symbol the run stopped on (it is in RESULT); `had` says whether it was in the set. */
function nextMissing({ dg, failure, exit, reports }) {
  const by = missingByLibrary(reports), stopped = !!(dg?.stop || failure || (exit && exit.reason !== 'exit' && exit.reason !== 'stopped'));
  const { sym } = stopped ? stopSymbol(dg, failure, exit) : { sym: null }, had = !!sym && [...by.values()].some((e) => e.has(sym));
  if (had) for (const e of by.values()) e.delete(sym);
  for (const [k, e] of [...by.entries()]) if (!e.size) by.delete(k);
  return { stopped, sym, had, libs: [...by.entries()].sort((a, b) => b[1].size - a[1].size), total: [...by.values()].reduce((a, e) => a + e.size, 0) };
}
/** The "Next likely stops" section, short: the count per library and the first 10 symbols (the whole list is in the import section), and the instruction scan's count. */
export function nextStopLines({ dg, failure, exit, reports = [], importAnalysis }) {
  const L = [], { stopped, sym, had, libs, total } = nextMissing({ dg, failure, exit, reports });
  if (libs.length) {
    L.push(`next likely stops: ${total} ${had ? 'more ' : ''}symbols the stopped image imports and nobody provides${had ? ` (besides ${sym}, the one it stopped on)` : ''}, in ${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}; strict mode stops at each by name where it is first used`);
    L.push(`  per library: ${libs.slice(0, 12).map(([l, e]) => `${l} ${e.size}`).join(', ')}${libs.length > 12 ? `, … ${libs.length - 12} more libraries` : ''}`);
    const first = libs.flatMap(([l, e]) => [...e].sort().map((n) => `${n} (${l})`)).slice(0, 10);
    L.push(`  first ${first.length}: ${first.join(' ')}${total > first.length ? ` … all ${total} under "${SECTIONS.imports}"` : ''}`);
  } else if (importAnalysis && !importAnalysis.skipped) { if (stopped) L.push(`next likely stops: ${weakNullSummary(importAnalysis).total ? 'no unresolved import' : 'none found from the imports'} (the analysis before the run found ${importAnalysis.total} unresolved imports in the app's own images${importAnalysis.total ? `, all named under "${SECTIONS.imports}"` : ''}); a stop that is not a missing import cannot be predicted`); }
  else if (stopped) L.push('next likely stops: not known (no import analysis for this run)');
  { const w = weakNullSummary(importAnalysis);   // weak imports nobody provides: bound NULL, so a call crashes where it is made (not by name as a missing import does)
    if (w.total) {
      L.push(`next likely stops: ${w.total} weak imports bound NULL (nobody provides them; the device reports iOS 27.2, so the app's availability checks pass and a call to a function crashes), in ${w.per.length} librar${w.per.length === 1 ? 'y' : 'ies'}`);
      L.push(`  per library: ${w.per.slice(0, 12).map((e) => `${e.library} ${e.count}`).join(', ')}${w.per.length > 12 ? `, … ${w.per.length - 12} more libraries` : ''}`);
      const first = w.names.slice(0, 10).map((x) => `${shortSymbol(x.name, 80)}${x.kind === 'function' ? '' : ` [${x.kind}]`} (${libShort(x.library)})`);
      L.push(`  first ${first.length}: ${first.join(' ')}${w.total > first.length ? ` … all named under "${SECTIONS.imports}"` : ''}`);
    } }
  { const sel = selectorNames(importAnalysis, 60);   // the selectors nothing implements (the whole list is under the import section)
    if (sel.total) {
      L.push(`next likely stops: ${sel.total} Objective-C selectors the app's own code sends that no loaded library implements (${SELECTOR_NOTE})`);
      L.push(...wrapLines(`${sel.names.join(' ')}${sel.total > sel.names.length ? ` … all ${sel.total} under "${SECTIONS.imports}"` : ''}`, '  ', '  ', 8));
    } }
  { const lines = importAnalysis?.instructionLines ?? [];   // the instructions of the app's own code the engine does not execute (macho/insn-scan.js): they stop the run in both modes
    if (lines.length) L.push(`${lines[0]}${lines.some((l) => /^    /.test(l)) ? ` (they stop the run in both modes where they are reached; each named under "${SECTIONS.imports}")` : ''}`); }
  return L;
}
/** The whole list of the next likely stops, per library (deduplicated, capped), for the import section: one copied summary tells a front the set it must provide. */
export function nextStopFullLines({ dg, failure, exit, reports = [] }) {
  const L = [], { sym, had, libs, total } = nextMissing({ dg, failure, exit, reports }), CAP = 40, LIBS = 12;
  if (!libs.length) return L;
  L.push(`what the stopped image imports and nobody provides (the next likely stops), whole: ${total} symbols${had ? ` besides ${sym}` : ''}, in ${libs.length} librar${libs.length === 1 ? 'y' : 'ies'}`);
  for (const [lib, set] of libs.slice(0, LIBS)) { const names = [...set].sort(); L.push(`  ${lib} (${names.length}): ${names.slice(0, CAP).join(' ')}${names.length > CAP ? ` … +${names.length - CAP} more` : ''}`); }
  if (libs.length > LIBS) L.push(`  … ${libs.length - LIBS} more libraries (${libs.slice(LIBS).reduce((a, [, e]) => a + e.size, 0)} symbols)`);
  return L;
}
export function diagnosticsSummary({ rules = null, installed = null, info, report, exit, reports = [], settings, build, network = [], webViews = [], steadyMemory = null, failure = null, traceTail = [], imageFiles = null, swiftcore = null, swiftLoaded = null, sysfwEvents = [], importAnalysis = null, storedNotes = [], thrown = null, iconLogs = [], adsState = null, clientIdentities = null, harReplay = null }) {
  const mib = (n) => `${((n ?? 0) / 1048576).toFixed(1)} MiB`, dg = report?.diagnostics ?? null, ran = !!(report || exit);
  const mode = dg?.mode ?? report?.mode ?? (settings?.tolerate === 'report' ? 'tolerant' : 'strict');
  const S = Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, []]));
  // 0. PRIORITY: what is needed to act, on the first screen of one photo (PRIORITY_MAX_LINES lines of at most PRIORITY_WIDTH characters); the sections below say it whole
  const httpErrors = httpErrorSummary(network);
  const browserFetchFailures = network.filter((e) => e.failure?.reason === 'browser-fetch-rejected').length;
  S.priority.push(...priorityLines({ dg, failure, exit, reports, report, importAnalysis, build, info, mode, sysfwEvents, httpErrors, browserFetchFailures }));
  { const line = thrownPriorityLine(thrown ?? dg?.thrown, { width: PRIORITY_WIDTH, stopped: !!(dg?.stop || failure || (exit && exit.reason !== 'exit' && exit.reason !== 'stopped')) });   // the errors the app threw and caught (thrown-errors.mjs)
    if (line) { S.priority.splice(S.priority.length ? 1 : 0, 0, clip(line)); S.priority.length = Math.min(S.priority.length, PRIORITY_MAX_LINES); } }
  // 1. RESULT
  S.result.push(...headlineLines({ dg, failure, exit, reports, settings, report, importAnalysis }));
  // 2. Stop details: the page's FAILED block, the engine's stop, its cause, the end, the fault or trap report (every thread and the detailed crash report have their own sections, at the end)
  { const L = S.stop;
    if (failure) {
      L.push(`FAILED: ${failure.sentence}`);
      L.push(`  phase: ${failure.phase}${failure.kind ? `; kind: ${failure.kind}` : ''}${failure.image ? `; image: ${failure.image}` : ''}${failure.where ? `; at ${failure.where}` : ''}`);
      if (failure.step) L.push(`  last Worker step: ${failure.step}`);
      if (failure.detail && !(dg?.stop?.message && failure.detail.includes(dg.stop.message.slice(0, 80)))) L.push(`  stopped at: ${shortUrls(failure.detail).split('\n').slice(0, 12).join('\n         ')}`);   // the engine's own stop is printed once, below, with its report
      if (failure.stack && !/^APKError:/.test(String(failure.stack))) L.push(`  JS stack (internal error):\n${String(failure.stack).split('\n').slice(0, 16).map((l) => `    ${shortStack(l)}`).join('\n')}`);
    }
    if (dg?.stop) L.push(`stopped at: ${dg.stop.kind}${dg.stop.symbol ? ` ${dg.stop.symbol}` : ''}${dg.stop.library ? ` from ${dg.stop.library}` : ''}: ${dg.stop.message}`);
    if (dg?.stop && isDataStop(dg.stop)) L.push('note: the run stopped on a missing DATA symbol (a variable or constant, not a function). Tolerant mode cannot help with data imports: there is no neutral value for an arbitrary object, so the first read faults in both modes. The library that defines it is what is missing.');
    if (dg?.stop?.cause && likelyCause(dg) !== dg.stop.cause) L.push(`cause: ${dg.stop.cause}`);   // when it is RESULT's likely cause, it is printed there once
    if (exit) L.push(`end: ${exit.reason}${exit.code !== undefined && exit.code !== null ? ` (status ${exit.code})` : ''}${exit.message ? `: ${dg?.stop?.message && exit.message.includes(dg.stop.message.slice(0, 80)) ? `as in "stopped at" above${exitExtra(exit.message, dg.stop.message)}` : exit.message}` : ''}${exit.where ? ` at ${exit.where}` : ''}`);
    if (dg?.memory && /out-of-memory/.test(dg?.stop?.kind ?? '')) L.push(`memory: the guest memory ran out; where it went is under "${SECTIONS.memory}"`);
    for (const line of dg?.profileLines ?? []) S.time.push(line);
    for (const line of dg?.apiLines ?? []) S.time.push(line);   // the expensive library calls and their work (macho/api-accounts.js)   // where the instructions went, at any end (macho/profile.js): the top functions, the top call stacks, instructions per thread
    if (dg?.stall?.stalled) for (const line of dg.stall.lines) S.threads.push(line);   // a stall: the main thread's chain of waits (macho/stall.js), before every thread
    for (const line of dg?.threadLines ?? []) S.threads.push(line);
    if (!dg && exit?.stall?.beat) {   // a terminated Worker: the last heartbeat's profile and threads stand in for the report it could not send
      const b = exit.stall.beat;
      if (b.profile?.top?.length) S.time.push(`CPU profile at the last heartbeat (${b.profile.samples} samples of 2^20 instructions; the Worker sent no report): ${b.profile.top.map((f) => `${f.function} ${b.profile.samples ? Math.round((100 * f.samples) / b.profile.samples) : 0}%`).join('; ')}`);
      if (b.api) S.time.push(`expensive call in progress at the last heartbeat: ${b.api.api}${b.api.detail ? ` (${b.api.detail})` : ''} on ${b.api.thread}, ${b.api.instructions} instructions so far`);
      S.threads.push(...stallThreadLines(exit.stall));
    }   // every thread when the run ended without the app choosing to: state, what it waits for, where (macho/provenance.js threadsReport)
    for (const line of dg?.provenance?.lines ?? []) L.push(line);   // a fault or a trap: the function, the code before it, the frames, the initializer that ran (macho/provenance.js)
    if (dg) { const L = S.crash, fr = dg.stop?.faultReport;   // the engine's detailed crash report (a debug setting, off by default): plain text, kept whole
      if (fr?.text) { L.push(`detailed crash report (${fr.captured ?? 'engine'}${fr.thread !== undefined ? `, thread ${fr.thread}` : ''}; the registers, the app's memory at each pointer register, every thread, the heap history: the app's own data in words of memory):`); for (const line of String(fr.text).split('\n')) L.push(`  ${line}`); }
      else if (settings?.faultReport === true && dg.stop) L.push('detailed crash report: on, but this stop is not a crash the engine reports on (a segmentation fault, bad free, trap or signal)'); }
  }
  // 3. Next likely stops: the one complete place
  S.next.push(...nextStopLines({ dg, failure, exit, reports, importAnalysis }));
  // 3b. Thrown errors: every Swift error and Objective-C exception the app threw, caught or not (thrown-errors.mjs; the page's latest snapshot, else the report's)
  S.thrown.push(...thrownSectionLines(thrown ?? dg?.thrown ?? null));
  // 4. App: the bundle, its executable and platform, its installation, the libraries it links and how each was found
  { const L = S.app;
    if (info) {
      const e = info.executable;
      L.push(`app: ${info.displayName ?? info.bundleDir ?? '—'}${info.shortVersion ? ` ${info.shortVersion}` : ''} (${info.bundleId ?? 'no bundle id'}); executable ${info.executableName ?? '—'}${e?.ok ? `; ${e.chosen}, ${e.platformName}, minos ${e.minOS}, SDK ${e.sdk}` : e?.error ? `; ${e.error}` : ''}${info.refusals?.length ? `; REFUSED: ${info.refusals.map((r) => r.code).join(', ')}` : ''}`);
    } else L.push('app: none open');
    if (installed) L.push(`installed app: ${installed.bundleId}${installed.version ? ` ${installed.version}` : ''}, installed ${String(installed.installedAt).slice(0, 10)}${installed.updatedAt && installed.updatedAt !== installed.installedAt ? `, updated ${String(installed.updatedAt).slice(0, 10)}` : ''}`);
    if (dg) L.push(`platform (main image): ${dg.platform ? `${dg.platform.name}, minimum OS ${dg.platform.minos}, SDK ${dg.platform.sdk}` : 'unknown'}`);
    if (dg) {
      const c = dg.libraryCounts ?? {};
      L.push(`libraries: ${c.system ?? 0} from the system image, ${c.lab ?? 0} the lab's, ${c.bundleLoaded ?? 0} from the bundle, ${c.alias ?? 0} served by an alias, ${c.missingSystem ?? 0} missing system, ${c.bundleMissing ?? 0} missing in the bundle, ${c.failed ?? 0} failed, ${c.weakMissing ?? 0} weak and missing`);
      for (const l of (dg.libraries ?? []).filter((x) => !/^(lab|present|in bundle, loaded)/.test(x.state))) S.libraries.push(`  ${l.library}: ${l.state}${l.unresolved ? `; ${l.unresolved} unresolved` : ''}`);
    }
  }
  { const L = S.libraries;
    if (info?.linkedLibraries?.length && (!dg?.libraries)) {   // the libraries the app links, from the page's own reading of the bundle (the engine's report was not produced or is incomplete)
      const kind = (l) => (l.origin === 'in the app bundle' ? 'embedded' : /libSystem/.test(l.name) ? "system, the lab's own libSystem" : imageFiles ? (imageFiles.has(l.name) ? 'system, the lab has it' : 'system, the lab LACKS it') : 'system');
      L.push(`libraries linked (${info.linkedLibraries.length}, from the bundle): ${info.linkedLibraries.map((l) => `${l.short} [${kind(l)}${l.kind && l.kind !== 'load' ? `, ${l.kind}` : ''}${l.undefinedSymbols ? `, ${l.undefinedSymbols} undefined symbols` : ''}]`).join('; ')}`);
    }
  }
  // 5. What the app imports that the lab lacks: the analysis before the run (the instruction scan is under Next likely stops), the unresolved imports the run met, the engine's per-kind inventory
  { const L = S.imports;
    L.push(...importAnalysisLines(importAnalysis, { instructions: false }));
    L.push(...nextStopFullLines({ dg, failure, exit, reports }));
    { const sel = selectorNames(importAnalysis, 600);
      if (sel.total) { L.push(`Objective-C selectors the app's own images send that no loaded library implements, whole: ${sel.total}${importAnalysis.selectors.ms != null ? ` (found in ${Math.round(importAnalysis.selectors.ms)} ms)` : ''}${sel.total > sel.names.length ? `, the first ${sel.names.length}` : ''}`); L.push(...wrapLines(sel.names.join(' '), '  ', '  ', 200)); } }
    L.push(...(importAnalysis?.instructionLines ?? []).slice(1).some((l) => /^    /.test(l)) ? [`instructions the engine does not execute, each (the count is under "${SECTIONS.next}"):`, ...(importAnalysis.instructionLines.slice(1))] : []);
    if (dg) {
      L.push(`unresolved imports: ${dg.unresolvedTotal ?? 0}${dg.unresolved?.length ? ` (${dg.unresolved.map((u) => `${u.library} ${u.count}`).join(', ')})` : ''}`);
      const inv = dg.inventory ?? dg.unresolvedByKind ?? null;   // the engine's per-kind inventory of what is missing, when it sends one (functions, DATA symbols, classes...): counts per kind, then per library
      if (inv && typeof inv === 'object') {
        const count = (v) => (Array.isArray(v) ? v.length : typeof v === 'number' ? v : typeof v?.count === 'number' ? v.count : null);
        const kinds = (inv.byKind ?? inv.kinds ?? inv);
        const parts = Object.entries(kinds).filter(([, v]) => count(v) !== null).map(([k, v]) => `${count(v)} ${k}`);
        if (parts.length) L.push(`missing by kind: ${parts.join(', ')}`);
        const data = kinds.data ?? kinds.dataSymbols ?? null;
        if (Array.isArray(data) && data.length) L.push(`  missing DATA symbols (both modes fault on the first read): ${data.slice(0, 16).map((d) => (typeof d === 'string' ? d : `${d.symbol ?? d.name} (${d.library ?? '?'})`)).join('; ')}${data.length > 16 ? '; …' : ''}`);
        for (const l of inv.byLibrary ?? []) L.push(`  ${l.library}: ${Object.entries(l.kinds ?? l).filter(([k, v]) => k !== 'library' && typeof v === 'number').map(([k, v]) => `${v} ${k}`).join(', ')}`);
      }
    }
  }
  // 6. Tolerated, approximated and refused: every answer that is not Apple's behavior, named
  { const L = S.tolerated;
    if (dg) {
      L.push(`tolerant stubs that ran: ${dg.tolerantStubs?.length ? `${dg.tolerantStubs.length} functions, ${dg.tolerantStubCalls} answers: ${dg.tolerantStubs.slice(0, 30).map((t) => `${t.symbol} (${t.library}) x${t.count}`).join('; ')}` : 'none'}`);
      if (dg.tolerantClasses?.length) L.push(`tolerant: missing classes bound nil (${dg.tolerantClasses.length}): ${dg.tolerantClasses.slice(0, 16).map((t) => `${t.symbol} (${t.library})`).join('; ')}`);
      if (dg.missingHits?.length) L.push(`missing functions called (first ${dg.missingHits.length}, in order): ${dg.missingHits.slice(0, 24).map((h) => `${h.symbol} (${h.library})${h.caller ? ` from ${h.caller}` : ''}`).join('; ')}`);
      const parked = dg.parkedTraps ?? report?.parkedTraps ?? [];
      if (parked.length) L.push(`fatal traps (BRK) parked (${parked.length}, fatalTrapMode=${report?.fatalTrapMode ?? settings?.fatalTrapMode ?? 'park'}; not Apple's behavior): ${parked.slice(0, 12).map((t) => `thread ${t.tid}${t.threadName ? ` "${t.threadName}"` : ''} at ${t.where}${t.caller ? ` from ${t.caller}` : ''}`).join('; ')}`);
    }
    if (report?.diagnostics) { const d = report.diagnostics; L.push(`tolerated and named: ${d.tolerantStubs?.length ?? 0} functions answered zero/nil (${d.tolerantStubCalls ?? 0} calls), ${d.tolerantClasses?.length ?? 0} missing classes bound nil, ${d.ignoredClasses?.length ?? 0} classes ignored for a missing superclass, ${report.toleratedNotes?.length ?? 0} framework notes`); }
    if (ran && report?.toleratedNotes?.length) L.push(`answers the frameworks tolerated, as notes (${report.toleratedNotes.length}; not Apple's behavior): ${report.toleratedNotes.slice(0, 20).join('; ')}${report.toleratedNotes.length > 20 ? '; …' : ''}`);
    if (sysfwEvents.length) {   // the system frameworks front's host: documented-unavailable answers and what the system would end the app for
      const un = sysfwEvents.filter((e) => e.kind === 'unavailable'), by = new Map(); for (const e of un) by.set(e.text, (by.get(e.text) ?? 0) + 1);
      if (un.length) L.push(`system frameworks: ${un.length} calls of APIs the lab gives no working form (${un.filter((e) => e.mode === 'tolerant').length} answered neutral zero/nil in tolerant mode, ${un.filter((e) => e.mode !== 'tolerant').length} strict): ${[...by.entries()].slice(0, 12).map(([t, n]) => `${t} x${n}`).join('; ')}${by.size > 12 ? '; …' : ''}`);
      for (const e of sysfwEvents.filter((x) => x.kind === 'report').slice(0, 12)) L.push(`  system frameworks report ${e.report ?? ''}: ${JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => !['kind', 'report'].includes(k)))).slice(0, 200)}`);
      for (const e of sysfwEvents.filter((x) => x.kind === 'terminated')) L.push(`  the system would end the app: ${e.text}`);
    }
    if (ran) {
      const unsupported = reports.flatMap((r) => r.unsupported ?? []).filter((u) => !(dg?.stop?.message && u.kind !== 'symbol' && String(u.name ?? '').includes(dg.stop.message.slice(0, 80))));   // an instruction stop is printed once, as the stop
      if (unsupported.length) L.push(`unsupported (${unsupported.length}): ${unsupported.slice(0, 20).map((u) => `[${u.kind}] ${u.name}${u.library ? ` (${u.library})` : ''}`).join('; ')}`);
    }
    if (report?.assetLookups?.nil) L.push(`asset lookups that answered nil (${report.assetLookups.nil}; as iOS answers when the image or color is not there, each with the reason the lab found): ${report.assetLookups.last.map((d) => `${d.api} "${d.name}" in ${d.bundle} (traits ${d.traits}): ${d.reason}`).join('; ')}`);
    if (report?.refused?.length) L.push(`refused by name (${report.refused.length}): ${report.refused.slice(0, 12).join('; ')}${report.refused.length > 12 ? '; …' : ''}`);
    if (report?.sysctlMisses?.length) L.push(`sysctl keys not answered (ENOENT): ${report.sysctlMisses.slice(0, 12).join(', ')}${report.sysctlMisses.length > 12 ? ', …' : ''}`);
  }
  // 7. Run: timings, memory, downloads, app files, device events, stored data, the network and what the page showed for the app (web views, shares, sign-in sheets, services, keychain)
  const notes = storedNotes.map((l) => l.replace(/^\S+\s+/, '')), buildNotes = notes.filter((l) => /^build check:/.test(l)), dataNotes = notes.filter((l) => !/^build check:/.test(l));
  { const L = S.run;
    if (!ran) L.push('run: none yet');
    if (report) {
      const t = report.timings ?? {}, m = report.memory, s = report.stats ?? {};
      L.push(`timings: dependencies ${Math.round(t.fetchMs ?? 0)} ms, load ${Math.round(t.loadMs ?? 0)} ms, first frame ${report.ui?.firstFrameMs ? `${Math.round(report.ui.firstFrameMs)} ms` : 'none'}, run ${Math.round(t.runMs ?? 0)} ms; ${report.instructions ?? 0} instructions; tier ${report.tier ?? '—'}${report.tierReason ? ` (${report.tierReason})` : ''}; SwiftUI ${report.swiftuiConfig ?? '—'}`);
      if (report.omitted?.length || report.postError) L.push(`report message bounded by the Worker${report.postError ? ` (posting it as it was failed: ${report.postError})` : ''}: ${report.omitted?.length ?? 0} part(s) left out: ${(report.omitted ?? []).slice(0, 8).map((o) => `${o.path}: ${o.why}`).join('; ')}${(report.omitted?.length ?? 0) > 8 ? '; …' : ''}`);
      L.push(`guest clock: ${report.clock ?? 'host'}${report.clock === 'hybrid' ? ' (device time while the app works, real time while every thread waits)' : report.clock === 'paced' ? ' (device time while the app works, at the time per instruction measured from the run\'s pace; real time while every thread waits)' : ''}`);
      if (steadyMemory) L.push(`memory steady state: guest mapped ${mib(steadyMemory.first.mapped)} / guest heap live ${mib(steadyMemory.first.heapLive)} at the first frame; ${mib(steadyMemory.steady.mapped)} / ${mib(steadyMemory.steady.heapLive)} ${(steadyMemory.afterMs / 1000).toFixed(1)} s later (what the Worker can read; the browser's footprint, with V8 garbage and WebAssembly code, is larger and is measured from outside by tools/chrome-memory.mjs --idle 30; see macho/NOTES-FOR-LAB-UI.md)`);
      if (m) L.push(`memory: ${m.kind}; ${mib(m.sizeBytes)} grown, ${mib(m.mappedBytes)} mapped, guest heap ${mib(m.heapLiveBytes)} live / ${mib(m.heapPeakBytes)} peak${m.jsHeapUsed ? `; JS heap ${mib(m.jsHeapUsed)}` : ''}`);
      L.push(`system image: ${s.networkFiles ?? 0} files from the network (${mib(s.transferBytes)} transferred, ${mib(s.networkBytes)} uncompressed), ${s.cacheFiles ?? 0} from the cache; ${s.syncFetches?.length ?? 0} fetched while running${s.fallbacks?.length ? `; fallbacks: ${s.fallbacks.slice(0, 4).join('; ')}` : ''}`);
      const hf = report.ui?.heif; if (hf && (hf.decoded || hf.failed)) L.push(`asset catalog HEIF images: ${hf.decoded} decoded by the browser's HEVC decoder (${hf.decoders.join('; ') || 'none'}, ${hf.ms} ms; colour conversion by the lab)${hf.alphaApproximate ? `, ${hf.alphaApproximate} with ${hf.alphaApproximateNote}` : ''}${hf.failed ? `, ${hf.failed} NOT decoded: ${hf.last.join('; ')}` : ''}`);
      const f = report.appFiles; if (f && (f.releasedBytes || f.expanded || f.preloaded)) L.push(`app files: ${mib(f.releasedBytes)} released after mapping (${f.releasedImages} images); read again afterwards: ${f.rereads} (${mib(f.bytesReread)}); expanded on demand: ${f.expanded} (${mib(f.bytesExpanded)})${f.preloaded ? `; ${f.preloaded} (${mib(f.bytesPreloaded)}) taken from the copies the page kept from an earlier Run of this app (no inflate)` : ''}`);
      if (report.tcache?.rejected) L.push(`translation cache: REJECTED (${report.tcache.rejected}); the run translated without it`);
      if (report.systcache?.enabled && report.systcache.text) L.push(`${report.systcache.text}; ${report.systcache.used} used, ${report.systcache.refused} refused by the instruction check`);
      { const ip = report.systcache?.enabled ? report.systcache.interactPart : null; if (ip) L.push(ip.off ? `system translation cache, interaction part: not fetched (${ip.off})` : `system translation cache, interaction part: ${ip.regions} regions imported for ${ip.images} images after ${ip.after}${ip.rejected?.length ? ` (${ip.rejected.length} rejected)` : ''}`); }
      const ev = report.pageEvents; if (ev && (ev.background || ev.foreground || ev.memoryWarning || ev.contentSizeCategory || ev.openURL || ev.screen || ev.notDelivered?.length)) L.push(`device events sent to the app: background ${ev.background}, foreground ${ev.foreground}${ev.scenePhase ? ` (${ev.scenePhase} as SwiftUI scenePhase)` : ''}, memory warnings ${ev.memoryWarning}, Dynamic Type changes ${ev.contentSizeCategory}${ev.screen ? `, screen resizes ${ev.screen} (another model or orientation, applied to the running app)` : ''}${ev.openURL ? `, links opened ${ev.openURL}` : ''}${ev.notDelivered?.length ? `; NOT delivered (the app's main loop takes no such event): ${ev.notDelivered.join(', ')}` : ''}`);
    }
    if (dataNotes.length) L.push(`stored data: ${dataNotes.slice(0, 8).map((l) => l.replace(/^stored data:\s*/, '')).join(' | ')}`);
    const ads = report?.adsState ?? adsState;
    if (ads?.enabled && ads?.sdkDetected) {
      const c = ads.counters ?? {};
      L.push(`Google Ads test engine: active (preset=${ads.preset ?? 'custom'}, appId=${ads.appId ?? 'none'}, initialized=${ads.initialized ? (ads.initStatus?.state ?? 'READY') : 'no'}) — loads=${c.loads ?? 0} fills=${c.fills ?? 0} fails=${c.failures ?? 0} impressions=${c.impressions ?? 0} clicks=${c.clicks ?? 0} rewards=${c.rewards ?? 0} paid=${c.paidEvents ?? 0} (${c.paidTotalMicros ?? 0} micros)`);
    }
    L.push(...webViews);
    if (ran) {
      if (rules && (rules.mocks.length || rules.blocks.length)) {
        const hits = (key, name) => network.filter((e) => e[key] === name).length;
        if (rules.mocks.length) L.push(`endpoint mocks active (answered by the lab, not sent): ${rules.mocks.map((n) => `"${n}" ${hits('mockedBy', n)} hits`).join('; ')}`);
        if (rules.blocks.length) L.push(`blocked calls active (not made): ${rules.blocks.map((n) => `"${n}" ${hits('blockedBy', n)} hits`).join('; ')}`);
      }
      if (rules?.redirects?.length) L.push(`redirect hosts active (the app saw its own URL): ${rules.redirects.join('; ')}`);
      { const condLine = networkConditionSummaryLine(settings?.network?.condition); if (condLine) L.push(condLine); }
      { const harLines = harReplaySummaryLines(harReplay); if (harLines) L.push(...harLines); }
      const failed = network.filter((e) => e.error);
      const relayed = network.filter((e) => e.relay).length;
      if (relayed) L.push(`APK Lab Relay: ${relayed} URLSession requests routed through the local relay`);
      const mtls = Array.isArray(clientIdentities) && clientIdentities.length ? clientIdentities : (Array.isArray(report?.clientIdentities) && report.clientIdentities.length ? report.clientIdentities : []);
      if (mtls.length || settings?.network?.clientCertHosts) {
        const items = mtls.map((c) => {
          const exp = c.notAfter !== null && c.notAfter !== undefined ? `, expires ${new Date(c.notAfter).toISOString().slice(0, 10)}` : '';
          return `${c.dest}${c.auto ? ' [auto]' : ''}: ${c.state}${c.subject ? ` (CN=${c.subject}${exp})` : ''}${c.uses ? ` (${c.uses} req)` : ''}${c.detail && c.state !== 'presented' ? ` — ${c.detail}` : ''}`;
        });
        L.push(`client certificates (mTLS): ${items.length ? items.join('; ') : `configured for ${settings.network.clientCertHosts} (none presented)`}`);
      }
      if (network.some((e) => !e.socket && !e.webView && !e.ws && !e.relay)) L.push(`not observable through the browser's fetch (URLSession): redirects are followed by the browser (${network.filter((e) => e.redirected).length} seen; intermediate status and Location are not visible); Set-Cookie and the browser's cookie jar (cookies are neither sent nor stored for the app: credentials omitted); the browser's own login dialog (never shown; a 401 reaches the app); server trust / TLS details (the browser's, not reported)`);
      { const wss = network.filter((e) => e.ws); if (wss.length) L.push(`WebSockets: ${wss.length} (${wss.filter((e) => e.status === 101).length} opened, ${wss.filter((e) => e.error).length} failed); a browser cannot carry: request headers (only subprotocols), the app's cookies, ping and pong frames (sendPing fails by name), close codes other than 1000 and 3000-4999, maximumMessageSize, the reason of a failure before the handshake${wss.some((e) => /headers a browser does not send/.test(e.note ?? '')) ? '; this run set headers that were not sent' : ''}`); }
      const sockets = network.filter((e) => e.socket);
      L.push(`network: ${network.length} requests${sockets.length ? ` (${sockets.length} socket traffic: BSD sockets over the same transport, DNS and refused cases included)` : ''}${failed.length ? `, ${failed.length} failed (${failed.slice(0, 6).map((e) => `${e.method} ${e.url}: ${e.error}`).join('; ')})` : ''}`);
      for (const e of failed.slice(0, 6)) {
        if (e.note) L.push(`  network ${e.method} ${e.url}: ${e.note}`);
      }
      if (httpErrors) L.push(`recorded HTTP error responses: ${httpErrors}`);
    }
  }
  // 7b. Guest memory: where the guest's address buffer went (the engine's census, made when its report was built)
  S.memory.push(...memorySectionLines(dg?.memory));
  // 8. Lab and environment: the lab build and its check, the engine settings, the Swift runtime, the device identity, the browser and its features
  { const L = S.lab;
    L.push(`lab build: ${build?.revision ? `${build.revision}${build.built ? ` (${build.built})` : ''}` : 'local (no build-info.json)'}; browser: ${browserName()}; engine: ${settings?.engine ?? '—'}; mode: ${mode}`);
    if (buildNotes.length) L.push(...buildNotes.slice(0, 4));
    const trapMode = report?.fatalTrapMode ?? settings?.fatalTrapMode ?? 'stop';
    L.push(`engine settings: mode ${mode}${trapMode !== 'stop' ? `; fatal traps ${trapMode}` : ''}; thrown errors ${(thrown ?? dg?.thrown) ? 'recorded' : settings?.thrownErrors === false ? 'not recorded' : 'recorded unless ?engine-query=thrown=0'}; guest clock ${report?.clock ?? settings?.clock ?? 'hybrid'}; SwiftUI image ${report?.swiftuiConfig ?? settings?.swiftuiConfig ?? 'release'}; translation cache ${settings?.translationCache === false ? 'off' : 'on'}; system translation cache ${report?.systcache?.enabled ?? settings?.systemTranslationCache === true ? 'on' : 'off'}; translate on compiler Workers ${(report?.multithreading?.translateOnWorkers?.on ?? settings?.translateOnWorkers === true) ? 'on' : 'off'}; CoreGraphics rasterizer ${(report?.cgRaster ? report.cgRaster.on : settings?.cgRasterWasm === true) ? 'native WebAssembly' : 'arm64 code'}; keep app data ${settings?.keepContainer === false ? 'off' : 'on'}; detailed crash report ${settings?.faultReport === true ? 'on' : 'off'}; translation ${report?.tierTuning ?? (settings?.arm64Translate === false ? 'off' : 'on')}; headless rendering ${settings?.headlessRender === true ? 'on (on-demand)' : 'off'}`);
    { const rt = swiftLoaded ?? swiftRuntimeOfImage(swiftcore); if (rt) L.push(swiftRuntimeLine(rt, { fromRun: !!swiftLoaded, choice: swiftcore?.choice })); }
    { const d = report?.deviceIdentity; if (d) { const gib = (n) => `${+(n / 1073741824).toFixed(2)} GiB`; L.push(`device identity (the same for every app): iOS ${d.osVersion} (${d.osBuild}), ${d.machine}, ${d.cpuCount} CPUs, memory ${gib(d.memoryBytes)}, app memory limit (appMemoryLimitBytes) ${gib(d.appMemoryLimitBytes)} (${d.appMemoryLimitBytes} bytes), page size ${d.pageSize}, disk ${gib(d.diskBytes)} (${gib(d.diskFreeBytes)} free)`); } }
    if (report) S.browser.push(`browser features: ${Object.entries(report.features ?? {}).map(([k, v]) => `${k} ${v ? 'yes' : 'no'}`).join(', ')}`);
  }
  // 8b. Icons: resolution & draw diagnostics across catalogs, UIKit/SwiftUI bridges, and canvas painter
  if (iconLogs?.length) {
    let syms = 0, bitmaps = 0, misses = 0;
    for (const line of iconLogs) {
      if (line.includes('symbolPlaceholder') || line.includes('SF Symbol placeholder')) syms++;
      if (line.includes('app asset bitmap') || line.includes('UIKit/CG decoded bitmap') || line.includes('custom .symbolset')) bitmaps++;
      if (/\b(?:MISS|NIL|MISSING|ERROR)\b/.test(line)) misses++;
    }
    S.icons.push(`summary: ${iconLogs.length} events (${bitmaps} app bitmaps/custom glyphs, ${syms} default SF Symbol fallbacks, ${misses} misses/errors)`);
    for (const line of iconLogs.slice(0, 120)) S.icons.push(line);
    if (iconLogs.length > 120) S.icons.push(`… (+${iconLogs.length - 120} more icon events; see Execution log [icon])`);
  }
  // 9. Execution log (tail)
  tail(S.log, traceTail);
  const out = [`iOS Browser Lab diagnostics summary · ${new Date().toISOString()}`];
  for (const [k, title] of Object.entries(SECTIONS)) if (S[k].length) out.push('', `== ${title} ==`, ...S[k]);
  return scrubPaths(out.join('\n'));
}
/** The PRIORITY section's limits: the first screen of one phone photo of a laptop screen. */
export const PRIORITY_MAX_LINES = 35, PRIORITY_WIDTH = 150;
const clip = (line, width = PRIORITY_WIDTH) => (line.length > width ? `${line.slice(0, width - 1)}…` : line);
/** A text in at most `max` lines of PRIORITY_WIDTH characters: the first after `first`, the others after `next`, cut at "; " or a space; the last line ends with … when text is left. */
export function wrapLines(text, first, next = '    ', max = 2) {
  const out = []; let rest = String(text ?? '').replace(/\s+/g, ' ').trim(), prefix = first;
  while (rest && out.length < max) {
    const room = PRIORITY_WIDTH - prefix.length;
    if (rest.length <= room) { out.push(prefix + rest); rest = ''; break; }
    if (out.length === max - 1) { out.push(`${prefix}${rest.slice(0, room - 1)}…`); rest = ''; break; }
    const cut = Math.max(rest.lastIndexOf('; ', room - 1) + 1, rest.lastIndexOf(' ', room), Math.floor(room * 0.6));
    out.push(prefix + rest.slice(0, cut).trimEnd()); rest = rest.slice(cut).trim(); prefix = next;
  }
  return out;
}
/** A library's short name: the file name of a path (/System/Library/Frameworks/X.framework/X -> X). */
const libShort = (l) => (l ? String(l).replace(/^.*\//, '') : l);
/** A long path inside a loader's text cut to its file name. */
const shortPaths = (t) => String(t ?? '').replace(/(?:\/[^\s/;,()[\]]+)+\/([^\s/;,()[\]]+)/g, '…/$1');
/** A loader's explanation in at most `max` characters: its first part (the ordinal and the file chosen) and its last (the symbol-table verdict) always, the parts between as they fit. */
function squeezeLookup(how, max = 2 * (PRIORITY_WIDTH - 12)) {
  const parts = shortPaths(how).split('; ');
  { const t = /^symbol tables: (.*)$/.exec(parts.at(-1) ?? '');   // the images that define it (the verdict) named, the ones that only import it counted
    if (t) { const e = t[1].split(', '), imp = e.filter((x) => /imports it \(undefined\)$/.test(x)), def = e.filter((x) => !imp.includes(x));
      parts[parts.length - 1] = `symbol tables: ${[...def, ...(imp.length ? [`${imp.length} image${imp.length === 1 ? '' : 's'} only import${imp.length === 1 ? 's' : ''} it`] : [])].join(', ')}`; } }
  if (parts.join('; ').length <= max || parts.length < 3) return parts.join('; ');
  const first = parts[0], last = parts.at(-1), mid = []; let len = first.length + last.length + 8;
  for (const p of parts.slice(1, -1)) { if (len + p.length + 2 > max) break; mid.push(p); len += p.length + 2; }
  return [first, ...mid, ...(mid.length < parts.length - 2 ? ['…'] : []), last].join('; ');
}
/** How many: 1234567 -> 1.23 M. */
const count = (n) => (typeof n !== 'number' ? '?' : n >= 1e9 ? `${(n / 1e9).toFixed(2)} G` : n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)} k` : String(n));
const seconds = (ms) => (ms >= 10000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
/** A frame "#3 image+0x400 (symbol+0x30)" with its symbol short (Swift names read, cut to 90 characters); the image and offsets are kept. */
export function shortFrame(f) {
  const m = /^(\S+ \S+) \((.+)\+(0x[0-9a-f]+)\)(.*)$/.exec(String(f));
  return clip(m ? `${m[1]} (${shortSymbol(m[2], 90)}+${m[3]})${m[4]}` : shortSwiftNamesIn(f));
}
const frameImage = (f) => /^(?:#\d+|pc|lr|at) (.+?)\+0x[\da-f]+(?= |$)/i.exec(String(f))?.[1] ?? null;
function httpErrorSummary(network) {
  const counts = new Map();
  for (const { status, socket, webView, ws } of network) {
    if (socket || webView || ws || !Number.isInteger(status) || status < 400 || status > 599) continue;
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a - b).map(([status, count]) => `${status} ×${count}`).join(', ');
}
/** The loader's explanation of a missing import: in the stop's message ("how the loader looked it up for ...: ...") or in the analysis before the run. */
function lookupOf(msg, sym, importAnalysis) {
  const m = /how the loader looked it up for [^:]+: ([\s\S]*)$/.exec(String(msg ?? ''));
  if (m) return m[1].replace(/; last lab functions called: [\s\S]*$/, '');
  for (const img of importAnalysis?.images ?? []) for (const l of img.libraries ?? []) { const how = l.lookups?.[sym]; if (how) return how; }
  return null;
}
/** The images that are the app's own (its executable and embedded frameworks), by the names frames use. */
function appImages(info, importAnalysis, report) {
  return new Set([libShort(info?.executableName), ...bundleImageNames({ report, importAnalysis, info })].filter(Boolean));
}
/**
 * The PRIORITY section: everything needed to act, most important first, within PRIORITY_MAX_LINES lines of PRIORITY_WIDTH characters: the outcome; what stopped
 * the run and the one detail that explains it; the app's top frames with short Swift names; the next likely stops; where the time went; what was tolerated;
 * the warnings that matter. Only what the engine and the page reported; every part is said again, whole, in the sections below.
 */
export function priorityLines({ dg, failure, exit, reports = [], report, importAnalysis, build, info, mode, sysfwEvents = [], httpErrors = '', browserFetchFailures = 0 }) {
  if (!report && !exit && !failure) return [];
  const stop = dg?.stop ?? null, stopped = !!(stop || failure || (exit && exit.reason !== 'exit' && exit.reason !== 'stopped'));
  const { msg, calledAt, dataRead, sym, lib } = stopped ? stopSymbol(dg, failure, exit) : { msg: '' };
  const whole = exit?.message && msg && exit.message.startsWith(msg) ? exit.message : msg;   // the engine's stop message is capped; the end message carries the rest
  const crashMsg = /crash message: ([\s\S]*)$/.exec(msg)?.[1] ?? /\(last stderr: ([\s\S]*)\)$/.exec(exit?.message ?? '')?.[1] ?? '';
  const exc = /uncaught exception '([^']+)', reason: '([\s\S]*?)'?$/.exec(crashMsg) ?? /uncaught exception '([^']+)', reason: '([\s\S]*?)'?$/.exec(msg);
  const fatal = /(?:^|[\s:])(?:(\S+\.swift:\d+): )?Fatal error: ([\s\S]*?)(?: \(trap BRK[^)]*\))?$/.exec(`${crashMsg || msg}`);
  const kind = !stopped ? null : dataRead || isDataStop(stop) ? 'data' : calledAt || stop?.kind === 'macho-unresolved' ? 'function' : exc ? 'exception' : fatal ? 'fatal'
    : /instruction/.test(msg) && /not implemented|not supported|unsupported/.test(msg) ? 'instruction' : /segmentation fault|bad free|trap|abort|signal|BRK/i.test(`${stop?.kind ?? ''} ${msg}`) ? 'crash' : 'other';
  const L = [];
  // 1. the outcome, in one line
  const ui = report?.ui ?? exit?.ui, firstMs = ui?.firstFrameMs, home = report?.pageEvents?.last?.source === 'home' && report.pageEvents.last.phase === 'background';
  const outcome = stopped ? (['exception', 'fatal', 'crash'].includes(kind) ? 'CRASHED' : 'STOPPED') : exit?.reason === 'exit' ? `ENDED (exit status ${exit.code ?? '?'})`
    : exit?.reason === 'stopped' ? `${home ? 'STOPPED BY HOME' : 'STOPPED BY USER'}${dg?.stall?.stalled ? ' in a DEADLOCK/STALL' : exit.terminated && !dg ? ' (the engine Worker did not answer: terminated, no report)' : dg?.profile ? (dg.profile.samples ? ' while busy' : ' while idle') : ''}` : 'RUNNING';
  const frame = ui ? (ui.frames ? `first frame ${firstMs !== null && firstMs !== undefined ? seconds(firstMs) : 'yes'} (${ui.frames} frames)` : 'NO first frame') : 'first frame ?';
  const runMs = report?.timings?.runMs ?? exit?.timings?.runMs ?? exit?.wallMs ?? null, steps = report?.instructions ?? dg?.profile?.instructions ?? exit?.steps ?? null;
  const rev = build?.revision ? String(build.revision).split(/\s/)[0].slice(0, 12) : 'local';
  L.push(clip(`${outcome} · ${mode} mode · lab ${rev} · run ${runMs !== null ? seconds(runMs) : '?'} · ${frame} · ${count(steps)} instructions`));
  // 2. the stop: what, from which library, the one detail that explains it (a stall: what no thread can get past)
  if (dg?.stall?.stalled && !stopped) L.push(...wrapLines(`${dg.stall.reason}; ${dg.stall.chain?.[0] ?? ''}`, 'STALL: ', '    ', 2));
  if (stopped) {
    const where = lib ? ` from ${libShort(lib)}` : '', s = sym ? shortSymbol(sym, 160) : null;
    if (kind === 'data') {
      L.push(...wrapLines(`missing DATA symbol ${s ?? '?'}${where}; its first read faults in both modes`, 'STOP: ', '    ', 2));
      const how = lookupOf(whole, sym, importAnalysis); if (how) L.push(...wrapLines(squeezeLookup(how), '  loader: ', '    ', 2));
    } else if (kind === 'function') {
      const libMissing = (dg?.libraries ?? []).some((l) => l.library === lib && /^missing/.test(l.state) && !/weak/.test(l.state));
      L.push(...wrapLines(`missing function ${s ?? '?'}${where}${libMissing ? ' (the library is not in the lab)' : ''}; ${mode === 'tolerant' ? 'tolerant mode did not answer it' : 'tolerant mode would answer zero/nil'}`, 'STOP: ', '    ', 2));
      const how = lookupOf(whole, sym, importAnalysis); if (how) L.push(...wrapLines(squeezeLookup(how), '  loader: ', '    ', 2));
    } else if (kind === 'exception') {
      L.push(clip(`STOP: uncaught exception ${exc[1]}${stop?.cause ? ` (${stop.cause})` : ''}`));
      L.push(...wrapLines(`'${exc[2].replace(/'$/, '')}'`, '  reason: ', '    ', 2));
    } else if (kind === 'fatal') {
      L.push(clip(`STOP: Swift fatal error${fatal[1] ? ` at ${fatal[1]}` : ''}`));
      L.push(...wrapLines(fatal[2], '  reason: ', '    ', 2));
    } else {
      const text = cutKeepingCrash(msg.replace(/^ARM64 (?:native code|interpreter): /, ''), 400, /; (?:the address|the last|last lab functions)/);
      L.push(...wrapLines(shortSwiftNamesIn(text || failure?.sentence || exit?.reason || 'the run'), kind === 'instruction' ? 'STOP: unsupported instruction: ' : kind === 'crash' ? 'STOP: crash: ' : 'STOP: ', '    ', 2));
      const addr = /; (the address (?:is|stands)[^;]*)/.exec(msg)?.[1]; if (addr) L.push(...wrapLines(shortSwiftNamesIn(shortPaths(addr)), '  ', '    ', 1));
    }
    const cause = likelyCause(dg); if (cause && kind !== 'exception') L.push(...wrapLines(shortSwiftNamesIn(shortPaths(cause)), '  cause: ', '    ', 1));
  }
  // 3. where: the app's top frames (the first frame that is not the app's, when the stop is there)
  const stack = stopped || exit?.reason === 'stopped' ? stoppedStack(dg, msg) : null;
  if (stack?.frames?.length) {
    const own = appImages(info, importAnalysis, report), isApp = (f) => own.has(libShort(frameImage(f))), app = own.size ? stack.frames.filter(isApp) : stack.frames;
    const top = stack.frames[0], shown = app.slice(0, 3);
    L.push(clip(`WHERE: ${stack.thread}; ${own.size ? `${app.length} of ${stack.frames.length} frames are the app's` : `${stack.frames.length} frames`}${shown.length && !isApp(top) && own.size ? `; at ${shortFrame(top)}` : ''}`));
    for (const f of shown) L.push(clip(`  ${shortFrame(f)}`));
  } else if (calledAt?.[3]) L.push(clip(`WHERE: called at ${shortFrame(`at ${calledAt[3]}`).slice(3)}`));
  if (kind === 'fatal' && httpErrors) L.push(clip(`NETWORK: recorded HTTP error responses ${httpErrors}`));
  if (kind === 'fatal' && browserFetchFailures) L.push(clip(`NETWORK: ${browserFetchFailures} browser fetch failure(s) (-1004); the browser did not give the Lab a cause (CORS, DNS, TLS or connection)`));
  // 4. next likely stops
  if (stopped) {
    const { libs, total } = nextMissing({ dg, failure, exit, reports });
    let names = libs.flatMap(([l, e]) => [...e].sort().map((n) => `${shortSymbol(n, 60)} (${libShort(l)})`)), n = total, per = libs.map(([l, e]) => `${libShort(l)} ${e.size}`);
    if (!n && importAnalysis && !importAnalysis.skipped) {   // the analysis before the run: the app's own images
      const all = []; for (const img of importAnalysis.images ?? []) if (img.inBundle) for (const l of img.libraries ?? []) for (const x of [...(l.functions ?? []), ...(l.data ?? []), ...(l.classes ?? [])]) if (x !== sym) all.push(`${shortSymbol(x, 60)} (${libShort(l.library)})`);
      names = all; n = all.length; per = [];
    }
    const insns = importAnalysis?.instructions?.found, weak = weakNullSummary(importAnalysis);
    const weakText = weak.total ? `; ${weak.total} weak import${weak.total === 1 ? '' : 's'} bound NULL (${weak.names.slice(0, 3).map((x) => shortSymbol(x.name, 40)).join(', ')}${weak.total > 3 ? ', …' : ''})` : '';
    L.push(clip(`NEXT: ${n ? `${n} more missing import${n === 1 ? '' : 's'}${per.length ? ` (${per.slice(0, 4).join(', ')}${per.length > 4 ? ', …' : ''})` : ''}` : importAnalysis && !importAnalysis.skipped ? 'no other missing import' : 'not known (no import analysis)'}${weakText}${insns ? `; ${insns} instructions the engine does not execute` : ''}${selectorNames(importAnalysis, 0).total ? `; ${selectorNames(importAnalysis, 0).total} ObjC selectors no library implements (see "${SECTIONS.next}")` : ''}`));
    if (names.length) L.push(...wrapLines(`${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}`, '  ', '  ', 2));
  }
  // 5. time: the top functions; the expensive call when it took more than 5%
  const fns = dg?.profile?.samples ? (dg.profile.functions ?? []).slice(0, 3) : [];
  if (fns.length) L.push(clip(`TIME: ${fns.map((f) => `${f.percent}% ${shortSwiftNamesIn(f.function)}`).join('; ')}`));
  { const dom = dominantApiCall(dg?.apiCalls, 0.05); if (dom && dom.percent > 5) L.push(clip(`${fns.length ? '  ' : 'TIME: '}expensive call ${dom.api}: ${dom.percent}% of the instructions (${dom.calls} call${dom.calls === 1 ? '' : 's'}${dom.running ? `, ${dom.running} running` : ''}${dom.detail ? `; ${dom.detail}` : ''})`)); }
  // 6. tolerated and approximated: counts, the first 3 named
  let shownTolerated = [];
  { const stubs = dg?.tolerantStubs ?? [], classes = dg?.tolerantClasses ?? [], notes = report?.toleratedNotes ?? [], un = sysfwEvents.filter((e) => e.kind === 'unavailable');
    const unsupported = reports.flatMap((r) => r.unsupported ?? []).filter((u) => u.kind !== 'symbol').length;
    const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const parts = [stubs.length && `${pl(stubs.length, 'function', 'functions')} answered zero/nil (${pl(dg.tolerantStubCalls ?? 0, 'call', 'calls')})`, classes.length && `${pl(classes.length, 'class', 'classes')} nil`, notes.length && pl(notes.length, 'framework note', 'framework notes'), un.length && pl(un.length, 'unavailable system API call', 'unavailable system API calls')].filter(Boolean);
    if (parts.length || unsupported) {
      L.push(clip(`TOLERATED: ${parts.length ? parts.join(', ') : 'none'}; unsupported: ${unsupported}`));
      const named = [...stubs.map((t) => `${shortSymbol(t.symbol, 50)} (${libShort(t.library)}) x${t.count}`), ...classes.map((t) => `${shortSymbol(t.symbol, 50)} (${libShort(t.library)})`), ...notes.map((t) => shortSwiftNamesIn(t)), ...un.map((e) => e.text)].slice(0, 3);
      if (named.length) L.push(...wrapLines(named.join('; '), '  ', '  ', 1));
      shownTolerated = named;
    }
  }
  // 7. warnings that matter: nil named colors and images, fonts, the app's own warnings, a rejected translation cache, refusals
  { const W = [];
    for (const d of report?.assetLookups?.last ?? []) W.push(`missing ${/UIColor|Color/.test(d.api ?? '') ? 'named color' : 'image'} "${d.name}" in ${libShort(d.bundle)}: ${d.reason}`);
    for (const n of [...(report?.toleratedNotes ?? []), ...(info?.warnings ?? [])]) if (/font/i.test(n) && !shownTolerated.some((x) => x.includes(n))) W.push(n);   // a font note not already on the TOLERATED line
    for (const n of info?.warnings ?? []) if (!/font/i.test(n)) W.push(n);
    if (report?.tcache?.rejected) W.push(`translation cache rejected: ${report.tcache.rejected}`);
    for (const r of report?.refused ?? []) W.push(`refused: ${r}`);
    if (report?.pageEvents?.notDelivered?.length) W.push(`device events not delivered: ${report.pageEvents.notDelivered.join(', ')}`);
    const parked = dg?.parkedTraps ?? report?.parkedTraps ?? [];
    if (parked.length) W.push(`${parked.length} fatal trap(s) (BRK) parked: ${parked.slice(0, 2).map((t) => `thread ${t.tid} at ${t.where}`).join('; ')}`);
    const shown = [...new Set(W)].slice(0, 3);
    if (shown.length) { L.push(`WARNINGS (${new Set(W).size}):`); for (const w of shown) L.push(clip(`  ${shortSwiftNamesIn(w)}`)); }
  }
  return L.slice(0, PRIORITY_MAX_LINES).map((l) => clip(l));
}
/** The execution log's tail, without the lines that repeat the sections above ("report: ..." lines, the FAILED line, the summary-updated line). */
function tail(L, traceTail) {
  const keep = traceTail.filter((l) => !/^\S+\s+(report:|FAILED \(|diagnostics summary updated|exit: |unsupported \[|dyld: (mapped |\S+: \d+ rebases))/.test(l)).slice(-14);
  if (keep.length || traceTail.length) L.push(`execution log, last ${keep.length} lines${keep.length < traceTail.length ? ` (the ${traceTail.length - keep.length} lines that repeat this summary left out)` : ''}:${keep.length ? `\n${keep.map((l) => `  ${l}`).join('\n')}` : ''}`);
}
