// The instructions of the app's own images that the engine does not execute, found before the app runs: every word of the code sections (pure-instruction
// sections: __text, __stubs, ...) of each image in the app's bundle is decoded by the interpreter itself (engine/cpu.js execute) on a throw-away CPU whose
// memory and host entries refuse every access. A word the interpreter refuses by name (Arm64Unsupported) is listed with the reason the run would stop with;
// any other outcome (a load that would read memory, a branch, a system call, BRK) means the interpreter decodes it, so it is not listed. No app code runs.
//   - The result of a word does not depend on its address (the decoder looks only at the bits), so each distinct word is decoded once (a large app repeats most).
//   - Data the compiler placed inside a code section (LC_DATA_IN_CODE ranges, a literal pool, padding) decodes as whatever it happens to be: such words are
//     skipped where the image says so, and the 0 word (UDF #0, the usual padding) is counted apart; the rest are named "may be data" only when they decode as
//     unallocated.
import { Arm64Cpu, Arm64Unsupported } from '../engine/cpu.js?b=0f0e4fcfe3f7d6bc382d182569a111ffebb23ee2';

const PURE_INSTRUCTIONS = 0x80000000, SOME_INSTRUCTIONS = 0x400;   // section attributes (S_ATTR_PURE_INSTRUCTIONS, S_ATTR_SOME_INSTRUCTIONS)
const REFUSED = Symbol('scan: access refused');

/** A CPU that can decode any word and touch nothing: memory, host calls and the translation tier refuse. */
function scanCpu() {
  const memory = new Proxy({}, { get(_, key) { if (key === 'fpPrecise' || key === 'translationTier' || key === 'then') return undefined; return () => { throw REFUSED; }; } });
  const cpu = new Arm64Cpu(memory, { host: () => { throw REFUSED; }, translate: false });
  return cpu;
}
/** What the interpreter does with `word`: null when it decodes it, or the reason it refuses it ("a load/store encoding (memory tagging)"). */
function verdictOf(cpu, word) {
  cpu.x.fill(0n); cpu.pc = 0x100004000; cpu.lastIndirect = undefined;
  try { cpu.execute(word >>> 0, 0x100004000); return null; }
  catch (e) {
    if (e === REFUSED || !(e instanceof Arm64Unsupported)) return null;   // decoded: it reached memory, the host, or a stop of its own (BRK, a fault)
    const m = /^ARM64 interpreter: (.*) \(instruction 0x[0-9a-f]+ at [^)]*\) is not implemented/.exec(e.message);
    return m ? m[1] : e.message.replace(/ \(instruction .*$/, '');
  }
}
/** The data-in-code ranges of an image (LC_DATA_IN_CODE, parsed by macho.js), in the image's mapped addresses: [{ start, end }] sorted. */
function dataInCode(image) {
  const m = image.m, text = m.segments.find((s) => s.name === '__TEXT'); if (!m.dataInCode?.length || !text) return [];
  return m.dataInCode.map((d) => { const start = text.vmaddr + (d.fileoff - text.fileoff) + image.slide; return { start, end: start + d.length }; }).sort((a, b) => a.start - b.start);
}

/**
 * Scans the code sections of `images` (dyld images) in `process`'s memory. Returns { images: [{ image, words, distinct, unsupported: [{ reason, count,
 * words: [hex...], first: [describe...] }], zeroWords, dataSkipped }], total, distinct, ms }. `limit` bounds the locations kept per reason.
 */
export function scanInstructions(process, images, { limit = 3 } = {}) {
  const t0 = performance.now(), cpu = scanCpu(), verdicts = new Map(), out = [];
  let total = 0;
  for (const image of images) {
    const reasons = new Map(), skip = dataInCode(image); let words = 0, zeroWords = 0, dataSkipped = 0;
    const sections = image.m.sections.filter((s) => (s.flags & (PURE_INSTRUCTIONS | SOME_INSTRUCTIONS)) && s.size > 0);
    for (const s of sections) {
      const start = s.addr + image.slide, end = start + s.size;
      let bytes; try { bytes = process.memory.bytes(start, s.size); } catch { continue; }
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let k = 0;
      for (let off = 0; off + 4 <= bytes.length; off += 4) {
        const at = start + off;
        while (k < skip.length && skip[k].end <= at) k++;
        if (k < skip.length && skip[k].start <= at) { dataSkipped++; continue; }
        const word = view.getUint32(off, true); words++;
        if (word === 0) { zeroWords++; continue; }
        let v = verdicts.get(word); if (v === undefined) { v = verdictOf(cpu, word); verdicts.set(word, v); }
        if (v === null) continue;
        const r = reasons.get(v) ?? reasons.set(v, { reason: v, count: 0, words: [], first: [] }).get(v);
        r.count++; const hex = `0x${word.toString(16).padStart(8, '0')}`; if (r.words.length < 6 && !r.words.includes(hex)) r.words.push(hex);
        if (r.first.length < limit) r.first.push(process.describe(at));
      }
      void end;
    }
    total += words;
    const unsupported = [...reasons.values()].map((r) => ({ ...r, mayBeData: /unallocated or reserved/.test(r.reason) })).sort((a, b) => b.count - a.count);
    out.push({ image: image.shortName, words, unsupported, zeroWords, dataSkipped });
  }
  return { images: out, total, distinct: verdicts.size, ms: Math.round(performance.now() - t0), found: out.reduce((a, i) => a + i.unsupported.reduce((b, r) => b + r.count, 0), 0) };
}

/** The scan as text lines (the command line and the page's diagnostics summary print these). */
export function formatInstructionScan(scan) {
  const real = (img) => img.unsupported.filter((r) => !r.mayBeData), L = [];
  const count = scan.images.reduce((a, i) => a + real(i).reduce((b, r) => b + r.count, 0), 0);
  L.push(`instructions the engine does not execute (found before the run by decoding every word of the app's code sections, ${scan.total} words, ${scan.distinct} distinct, ${scan.ms} ms): ${count}${count ? '' : ' (none)'}`);
  for (const img of scan.images) {
    const list = real(img), data = img.unsupported.filter((r) => r.mayBeData);
    if (!list.length && !data.length) continue;
    L.push(`  ${img.image}: ${list.reduce((a, r) => a + r.count, 0)}${data.length ? `; ${data.reduce((a, r) => a + r.count, 0)} unallocated words that may be data in the code` : ''}`);
    for (const r of list) L.push(`    ${r.reason}: ${r.count} (${r.words.join(' ')}) first at ${r.first.join(', ')}`);
  }
  return L;
}
