// A cheap CPU profile of a run, so a busy app says where its instructions went (the diagnostics summary's "Where the time went").
// Sampling: the interpreter's heartbeat (engine/cpu.js, every 2^20 instructions of a thread) calls cpu.progress with the thread's cpu; the translation tier never
// runs past the instruction where the heartbeat falls (engine/translate.js enter), so the heartbeat lands in the interpreter with the exact pc and the registers
// written back, whichever tier ran the code before it. A sample is that pc, x30 and up to three return addresses of the frame chain (x29): integers in two Maps,
// nothing symbolized while the app runs. Names (image+symbol, process.describe) are made once, at the report. No guest code runs and nothing the guest sees changes.
export const PROFILE_INTERVAL = 0x100000;   // 2^20: the heartbeat's interval (engine/cpu.js)
const CALLERS = 3;

export class Profiler {
  constructor(process) { this.process = process; this.samples = 0; this.pcs = new Map(); this.stacks = new Map(); this.byCpu = new Map(); }
  /** One sample of the thread whose cpu reached the heartbeat. */
  sample(cpu) {
    const pc = cpu.pc; this.samples++;
    this.pcs.set(pc, (this.pcs.get(pc) ?? 0) + 1);
    this.byCpu.set(cpu, (this.byCpu.get(cpu) ?? 0) + 1);
    let key = `${pc}:${Number(cpu.x[30])}`, fp = Number(cpu.x[29]);
    const mem = this.process.memory;
    for (let i = 0; i < CALLERS && fp > 0x1000 && fp < 0x1000000000; i++) {   // the frame chain: [fp] the caller's fp, [fp+8] the return address
      let next, ret; try { next = mem.readPtr(fp); ret = mem.readPtr(fp + 8); } catch { break; }
      if (!ret) break; key += `:${ret}`; if (next <= fp) break; fp = next;
    }
    this.stacks.set(key, (this.stacks.get(key) ?? 0) + 1);
  }
}

/** The function an address is in, as a profile key: "symbol (image)", "lab function (libSystem)", or the address's own text when it has no symbol. */
export function functionOf(text) {
  const m = /^(\S+)\+0x[0-9a-f]+ \((.+?)\+0x[0-9a-f]+\)$/.exec(text); if (m) return `${m[2]} (${m[1]})`;
  const lab = /^libSystem \(lab\) (\S+)$/.exec(text); if (lab) return `${lab[1]} (lab libSystem)`;
  const stub = /^(\S+)\+0x[0-9a-f]+ \(a stub in /.exec(text); if (stub) return `a stub (${stub[1]})`;
  return text;
}

/**
 * The profile for the report: { interval, samples, instructions, functions: [{ function, samples, percent }] (top 15), stacks: [{ frames, samples, percent }]
 * (top 5; pc + 3 callers, by function), threads: [{ thread, instructions, samples }] }. Built from the counts only.
 */
/**
 * How well an image's addresses can be named: 'full' when its local symbols are there (its own symbol table, or the symbol sidecar the served image keeps them in,
 * tools/build-served-image.mjs), else 'export' (only the exported names: an address is named by the nearest export before it, which is often an unrelated
 * function). `retry`: an image whose sidecar is listed but was not read (the page's synchronous fetch of it failed or came too late) has it asked for again now,
 * at the report, never while the app runs. Returns { quality, why }.
 */
const hasLocalSymbols = image => {
  const st = image.m.symtab; if (!st) return false; const b = image.m.bytes;
  for (let i = 0; i < st.nsyms; i++) { const type = b[st.symoff + 16 * i + 4]; if ((type & 0x0e) === 0x0e && !(type & 0xe0) && !(type & 0x01)) return true; }   // N_SECT, not N_EXT, not a debugging entry
  return false;
};
function symbolQuality(process, image, retry, cache) {
  let q = cache.get(image); if (q) return q;
  const dyld = process.dyld; let listed = false; try { listed = !!dyld.exists(`${image.path}.symbols`); } catch { listed = false; }
  if (image.symbolSide?.length || hasLocalSymbols(image)) q = { quality: 'full' };
  else if (listed && retry) {
    image.symbolSide = undefined; image.sorted = undefined; image.scanned = undefined;   // read it again (dyld.eachSymbol): the first answer was null
    try { dyld.symbols(image); } catch { /* the sidecar could not be read: stays an export-only naming */ }
    q = image.symbolSide?.length ? { quality: 'full', fetchedAtReport: true } : { quality: 'export', why: 'its symbol sidecar is listed but could not be read' };
  } else q = { quality: 'export', why: listed ? 'its symbol sidecar was not read' : 'the image has only its exported symbols and no sidecar' };
  cache.set(image, q); return q;
}
export function profileReport(process, { top = 15, topStacks = 5 } = {}) {
  const prof = process?.profiler; if (!prof) return null;
  const dyld = process.dyld, quality = new Map(), imageOf = a => { try { return dyld?.imageAt(a) ?? null; } catch { return null; } };
  // the images of the top samples (by the samples of their pcs) get their symbol sidecar read now if it was not; the others are named with what they have
  const byImage = new Map(); for (const [pc, n] of prof.pcs) { const im = imageOf(pc); if (im) byImage.set(im, (byImage.get(im) ?? 0) + n); }
  const topImages = new Set([...byImage].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([im]) => im));
  const names = new Map(), name = (address) => {
    let n = names.get(address); if (n !== undefined) return n;
    const im = imageOf(address), q = im ? symbolQuality(process, im, topImages.has(im), quality) : null;   // before naming: the sidecar is read first
    let t; try { t = process.describe(address); } catch { t = `0x${address.toString(16)}`; }
    n = functionOf(t);
    if (q?.quality === 'export' && /\+0x[0-9a-f]+ \(.+\+0x[0-9a-f]+\)$/.test(t) && !/\(a stub in /.test(t)) n += ' (nearest export)';
    names.set(address, n); return n;
  };
  const pct = (n) => (prof.samples ? Math.round((n / prof.samples) * 1000) / 10 : 0);
  const fn = new Map(); for (const [pc, n] of prof.pcs) { const f = name(pc); fn.set(f, (fn.get(f) ?? 0) + n); }
  const functions = [...fn].sort((a, b) => b[1] - a[1]).slice(0, top).map(([f, n]) => ({ function: f, samples: n, percent: pct(n) }));
  // stacks: the sampled function, then its callers (x30 and the frame chain, return addresses named at the call: address - 4), each function once in a row
  const st = new Map();
  for (const [key, n] of prof.stacks) {
    const [pc, lr, ...rets] = key.split(':').map(Number), frames = [name(pc)];
    for (const a of [lr, ...rets]) { if (!a || a < 0x1000) continue; const f = name(a - 4); if (/^0x[0-9a-f]+$/.test(f)) break; if (f !== frames.at(-1)) frames.push(f); if (frames.length > CALLERS) break; }
    const k = frames.join(' <- '); st.set(k, (st.get(k) ?? 0) + n);
  }
  const stacks = [...st].sort((a, b) => b[1] - a[1]).slice(0, topStacks).map(([k, n]) => ({ frames: k.split(' <- '), samples: n, percent: pct(n) }));
  const threads = [...(process.threads?.threads?.values() ?? [])].map((t) => ({ thread: t.main ? 'main thread' : `thread ${t.tid}${t.name ? ` "${t.name}"` : ''}`, instructions: t.cpu?.steps ?? 0, samples: prof.byCpu.get(t.cpu) ?? 0, ...(t.state !== 'done' && t.cpu?.tierWanted === true && t.cpu.tier === undefined ? { noTranslationSlot: true } : {}) }))
    .sort((a, b) => b.instructions - a.instructions);
  const instructions = threads.reduce((a, t) => a + t.instructions, 0);
  const naming = [...quality].filter(([, q]) => q.quality === 'export' || q.fetchedAtReport).map(([im, q]) => ({ image: im.shortName, quality: q.quality === 'export' ? 'nearest export' : 'sidecar read at the report', ...(q.why ? { why: q.why } : {}) }));
  return { interval: PROFILE_INTERVAL, samples: prof.samples, instructions, functions, stacks, threads, naming };
}

/** The profile as text lines (the diagnostics summary's "Where the time went"; the command line). */
export function profileLines(p) {
  if (!p) return [];
  const L = [`CPU profile: ${p.samples} samples, one every ${p.interval} instructions of a thread (pc, and its callers by x30 and the frame chain), ${p.instructions} instructions in the threads alive at the end`];
  if (!p.samples) L.push('  no sample: no thread ran a whole sampling interval');
  else {
    L.push(`  top functions (${p.functions.length}):`);
    for (const f of p.functions) L.push(`    ${String(f.percent.toFixed(1)).padStart(5)}%  ${String(f.samples).padStart(6)}  ${f.function}`);
    L.push(`  top call stacks (the sampled function <- its callers):`);
    for (const s of p.stacks) L.push(`    ${String(s.percent.toFixed(1)).padStart(5)}%  ${String(s.samples).padStart(6)}  ${s.frames.join(' <- ')}`);
  }
  for (const x of p.naming ?? []) if (x.quality === 'nearest export') L.push(`  names in ${x.image} are the nearest export before the address: ${x.why}`);
  L.push(`  instructions per thread: ${p.threads.map((t) => `${t.thread} ${t.instructions}${t.samples ? ` (${t.samples} samples)` : ''}${t.noTranslationSlot ? ' (interpreter only: no translation slot was free)' : ''}`).join('; ')}`);
  const noSlot = p.threads.filter((t) => t.noTranslationSlot).length; if (noSlot) L.push(`  ${noSlot} thread${noSlot > 1 ? 's' : ''} ran on the interpreter only: every register-file slot of the translation tier was taken (engine/translate.js attach)`);
  return L;
}
