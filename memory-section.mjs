// The summary's "Guest memory" section: where the guest's address buffer went, from the engine's census (macho/memory-census.js, made once when the run's report is built:
// a stop, a crash, an exit; never during the run). Plain text, numbers with units; counts only for the host-side lists, no content. node --test tests/memory-section.test.mjs

const KIB = 1024, MIB = 1048576, GIB = 1073741824;
/** A byte count with its unit: B below 1 KiB, then KiB, MiB (one decimal), GiB (two). */
export function sizeText(n) {
  n = Number(n) || 0;
  return n >= GIB ? `${(n / GIB).toFixed(2)} GiB` : n >= MIB ? `${(n / MIB).toFixed(1)} MiB` : n >= KIB ? `${(n / KIB).toFixed(1)} KiB` : `${n} B`;
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const KIND_ORDER = ['images', 'arenas', 'large', 'mmap', 'stacks', 'other'];
const KIND_TITLES = { images: 'images', arenas: 'malloc arenas', large: 'malloc large blocks', mmap: 'mmap and vm regions', stacks: 'thread stacks', other: 'other' };

/** The lines of the section for a census (the engine's `diagnostics.memory`, plus any host lists the Worker added); [] when there is none. */
export function memorySectionLines(c) {
  if (!c) return [];
  if (c.error) return [`guest memory census: not read (${c.error})`];
  const L = [], b = c.buffer ?? {}, m = c.mapped ?? {}, h = c.heap ?? {}, f = c.free ?? {}, w = c.walk ?? null;
  const pct = b.ceiling ? ` (${(100 * b.size / b.ceiling).toFixed(1)}% of the ceiling)` : '';
  L.push(`guest address buffer: ${sizeText(b.size)} grown of a ${sizeText(b.ceiling)} ceiling${pct}; ${b.shared ? 'shared memory (parallel guest Workers)' : 'not shared'}; translation tier ${b.translated ? 'on' : 'off'}; mappings reach ${sizeText(b.addressWindowEnd)} above the image base`);
  const kinds = KIND_ORDER.filter(k => m.kinds?.[k]?.regions).map(k => `${KIND_TITLES[k]} ${sizeText(m.kinds[k].bytes)} (${plural(m.kinds[k].regions, 'region')})`);
  L.push(`mapped by the guest: ${sizeText(m.total)} in ${plural(m.regions ?? 0, 'region')}${kinds.length ? `: ${kinds.join(', ')}` : ''}`);
  if (c.freeRegions) L.push(`unmapped ranges kept for reuse (freeRegions): ${plural(c.freeRegions.ranges, 'range')}, ${sizeText(c.freeRegions.bytes)}, inside the buffer`);
  L.push(`heap: ${sizeText(h.live)} live in ${plural(h.blocks ?? 0, 'block')}, peak ${sizeText(h.peak)}; block headers add 16 B each (${sizeText(h.headerBytes)}); arena space not carved yet ${sizeText(h.uncarvedBytes)} in ${plural(h.arenas ?? 0, 'arena')}${h.slackBytes ? `, ${sizeText(h.slackBytes)} left at arena ends` : ''}; counters read from ${h.source ?? 'the allocator'} (exact)`);
  const smallFrom = f.smallFrom ? `, counted by ${f.smallFrom}` : '';
  L.push(`freed but kept: ${sizeText(f.bytes)} in ${plural(f.blocks ?? 0, 'block')}: small free lists ${sizeText(f.small?.bytes)} (${plural(f.small?.blocks ?? 0, 'block')}${smallFrom}), medium class lists ${sizeText(f.medium?.bytes)} (${plural(f.medium?.blocks ?? 0, 'block')} in ${plural(f.medium?.classes ?? 0, 'class', 'classes')}), large cache ${sizeText(f.large?.bytes)} (${plural(f.large?.blocks ?? 0, 'block')} in ${plural(f.large?.buckets ?? 0, 'size bucket')}), aligned cache ${sizeText(f.aligned?.bytes)} (${plural(f.aligned?.blocks ?? 0, 'block')})`);
  if (c.classes?.length) {
    L.push(`top ${c.classes.length} of ${c.classesDistinct ?? c.classes.length} size classes by live bytes${w?.capped ? ' (of the part of the heap walked)' : ''}:`);
    for (const k of c.classes) L.push(`  ${k.size} B: ${k.live} live blocks = ${sizeText(k.liveBytes)}${k.free ? `, ${k.free} freed and kept` : ''}${k.large ? ' (own region)' : ''}`);
  }
  if (w) {
    L.push(w.capped
      ? `heap walk: CAPPED at ${w.why}: read ${w.blocks} block headers in ${w.arenasWalked} of ${w.arenas} arenas (${sizeText(w.bytes)} of ${sizeText(w.arenaBytes)}) in ${Math.round(w.ms)} ms; the size classes and the small free lists above are those of the part read, the live and peak numbers are the allocator's counters`
      : `heap walk: read ${w.blocks} block headers in ${plural(w.arenas, 'arena')} (${sizeText(w.arenaBytes)}) and ${plural(w.large?.live.blocks + w.large?.free.blocks || 0, 'large block')} in ${Math.round(w.ms)} ms, complete`);
  }
  if (c.threads) L.push(`threads: ${c.threads.total} records, ${c.threads.ended} ended`);
  L.push(c.hostLists?.length ? `host-side lists of 1000 entries or more (counts only): ${c.hostLists.map(l => `${l.name} ${l.count}`).join('; ')}` : 'host-side lists of 1000 entries or more: none');
  for (const n of c.notes ?? []) L.push(`note: ${n}`);
  L.push(`census made when the report was built, in ${Math.round(c.ms ?? 0)} ms; autorelease pool pages are not counted (they are guest heap blocks)`);
  return L;
}
