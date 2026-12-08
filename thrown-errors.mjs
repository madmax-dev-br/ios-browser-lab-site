// The errors the app threw, caught or not, as the diagnostics summary shows them: the "Thrown errors" section and the PRIORITY line.
// The input is the engine's recorder snapshot (macho/thrown-errors.js snapshot(), sent by the binary engine's Worker as 'thrown'):
//   { total, groups: [{ key, kind, type, case, site, count, firstMs, lastMs, sample, last, rethrows, rethrowSites, overflow }], recent: [record], groupsOverflow, notes, hooks }
//   record: { n, kind ('swift' | 'objc'), ms (since launch), thread, queue, type, case, text, frames: [{ text, app, depth? }], group }
// An app that catches its errors and shows its own error screen does not stop, so nothing else in the summary names them: this section does.
import { shortSwiftNamesIn } from './swift-names.mjs?b=5fe1355b87404c431997adb17a036d121db66b3c';

export const THROWN_GROUPS_SHOWN = 30, THROWN_RECENT_SHOWN = 20, THROWN_APP_FRAMES_SHOWN = 3;

const secs = (ms) => `${((ms ?? 0) / 1000).toFixed(3)} s`;
const label = (g) => `${g.type ?? (g.kind === 'objc' ? 'NSException' : '?')}${g.case ? `.${g.case}` : ''}`;
const times = (n) => (n === 1 ? '' : ` ×${n}`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The errors thrown, an error thrown again (a catch that rethrows it, a library that rethrows what it caught) counted once. */
const distinct = (t) => t.total - (t.groups ?? []).reduce((n, g) => n + (g.rethrows ?? 0), 0);

/** One frame as the summary shows it (the Swift names short, the app's own frames marked). */
export function thrownFrame(f) { return `${f.app ? '[app] ' : ''}${shortSwiftNamesIn(f.text ?? '?')}${f.depth !== undefined ? ` (frame ${f.depth})` : ''}`; }

/** The PRIORITY line, or null when nothing was thrown: "CAUGHT ERRORS: 12 thrown (Swift.DecodingError.keyNotFound ×2, …), see Thrown errors". */
export function thrownPriorityLine(thrown, { stopped = false, width = 150 } = {}) {
  if (!thrown?.total) return null;
  const byType = new Map();
  for (const g of thrown.groups ?? []) { const k = label({ ...g, type: String(shortSwiftNamesIn(g.type ?? '')).split('.').pop() || g.type }); byType.set(k, (byType.get(k) ?? 0) + g.count); }   // the type without its module, to fit the line
  const parts = [...byType].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}${times(n)}`);
  const line = (k) => `${stopped ? 'THROWN ERRORS' : 'CAUGHT ERRORS'}: ${distinct(thrown)} thrown (${parts.slice(0, k).join(', ')}${parts.length > k ? `, ${parts.length - k} more type${parts.length - k === 1 ? '' : 's'}` : ''}), see Thrown errors`;
  let k = Math.min(parts.length, 6); while (k > 1 && line(k).length > width) k--;   // as many types as fit the PRIORITY width
  return line(k);
}

/** The "Thrown errors" section: what was recorded, then each type and site (in the order of its first throw, so the newest is last) with its text and the app's
 *  top frames, then the last throws one per line (newest last). */
export function thrownSectionLines(thrown) {
  if (!thrown) return [];
  const L = [], groups = thrown.groups ?? [], recent = thrown.recent ?? [];
  const hooks = thrown.hooks ?? {}, on = [hooks.swift && 'Swift throws', hooks.swiftTyped && 'typed Swift throws', hooks.objc && 'Objective-C exceptions'].filter(Boolean);
  if (!thrown.total) { if (thrown.notes?.length) { L.push(`nothing thrown (recorded: ${on.join(', ') || 'nothing: no hook was set'})`); for (const n of thrown.notes) L.push(`  note: ${n}`); } return L; }   // nothing thrown: no section (the engine settings line says it was recorded)
  const objc = groups.filter((g) => g.kind === 'objc').reduce((n, g) => n + g.count, 0);
  const n = distinct(thrown), again = thrown.total - n;
  L.push(`${n} thrown, caught or not (${plural(n - objc, 'Swift error')}, ${plural(objc, 'Objective-C exception')}${again ? `; ${again} more throws of the same error object, counted as rethrows` : ''}) at ${plural(groups.length, 'type and site', 'types and sites')}${thrown.groupsOverflow ? ` (+${thrown.groupsOverflow} throws past the group limit, counted only)` : ''}`);
  L.push(`  recorded: ${on.join(', ') || 'nothing'}; a throw that was caught does not stop the app: this list is what the app saw and handled itself`);
  for (const n of thrown.notes ?? []) L.push(`  note: ${n}`);
  L.push('by type and site (first thrown first):');
  for (const g of groups.slice(-THROWN_GROUPS_SHOWN)) {
    const r = g.last ?? g.sample, more = g.rethrows ? `, rethrown ${g.rethrows}× at ${(g.rethrowSites ?? []).map(shortSwiftNamesIn).join('; ')}` : '';
    L.push(`  ${label(g)}${times(g.count)}: first ${secs(g.firstMs)}${g.count > 1 ? `, last ${secs(g.lastMs)}` : ''}${r?.thread ? ` on ${r.thread}` : ''}${r?.queue ? ` (queue ${r.queue})` : ''}${more}`);
    if (g.sample?.text) L.push(`    ${shortSwiftNamesIn(g.sample.text)}`);
    if (g.last?.text && g.last.text !== g.sample?.text) L.push(`    last: ${shortSwiftNamesIn(g.last.text)}`);
    const frames = r?.frames ?? [], app = frames.filter((f) => f.app).slice(0, THROWN_APP_FRAMES_SHOWN);
    if (frames[0] && !frames[0].app) L.push(`    thrown in ${thrownFrame(frames[0])}`);
    for (const f of app) L.push(`    at ${thrownFrame(f)}`);
    if (!app.length) L.push(`    (no frame of the app's own code in the first ${frames.length} frames)`);
  }
  if (groups.length > THROWN_GROUPS_SHOWN) L.push(`  (${groups.length - THROWN_GROUPS_SHOWN} older types and sites not shown)`);
  const last = recent.slice(-THROWN_RECENT_SHOWN);
  if (last.length) {
    L.push(`last ${last.length} of ${thrown.total} throws (newest last; past 20 throws of one type and site only the count grows):`);
    for (const r of last) { const app = r.frames?.find((f) => f.app); L.push(`  #${r.n} ${secs(r.ms)} ${r.thread}: ${shortSwiftNamesIn(r.text ?? label(r))}${app ? ` — at ${thrownFrame(app).replace(/^\[app\] /, '')}` : ''}`); }
  }
  return L;
}
