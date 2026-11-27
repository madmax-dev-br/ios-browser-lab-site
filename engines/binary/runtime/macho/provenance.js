// Where a NULL came from, for a run that stops on a read, write or branch at a small address (a NULL pointer, or one with a small offset added).
// Built only when the run stops, from what the engine keeps anyway (cheap rings filled as it runs):
//   - lab functions that returned 0 / NULL recently (process.zeroReturns: name, caller, how many lab calls ago, thread), and tolerant stubs that answered 0;
//   - slots the fixups bound to 0 (dyld.zeroSlots: weak imports nobody provides, classes nil in tolerant mode), matched against what the faulting code
//     loaded: the GOT slot a stub jumped through (a branch to 0), or an ADRP + LDR pair among the instructions before the fault;
//   - classes objc ignored because their superclass is missing (a lookup of one by name is nil);
//   - the faulting instruction and the few before it (decoded), the base register and its value, the frame chain (x29) as image+offset, the thread, and
//     whether it ran during +load / an initializer / a dispatch_once block / a dispatch queue.
// When one cause is certain (the zero was loaded from a slot bound NULL for a missing symbol), `named` says so and the stop message gains it.
const SMALL = 0x10000;

/** A decoded instruction: a short text, and for loads/stores the base register and offset, for ADRP the page. Covers the forms faults happen in. */
export function decode(word, at) {
  const rd = word & 31, rn = (word >>> 5) & 31, R = (r, sf = 1) => r === 31 ? (sf ? 'sp' : 'wsp') : `${sf ? 'x' : 'w'}${r}`, Z = (r, sf = 1) => r === 31 ? (sf ? 'xzr' : 'wzr') : `${sf ? 'x' : 'w'}${r}`;
  if (((word & 0x9f000000) >>> 0) === 0x90000000) { const imm = (((word >>> 29) & 3) | (((word >>> 5) & 0x7ffff) << 2)), page = Math.floor(at / 4096) * 4096 + ((imm << 11) >> 11) * 4096; return { text: `adrp ${Z(rd)}, 0x${page.toString(16)}`, adrp: { rd, page } }; }
  if (((word & 0x3b000000) >>> 0) === 0x39000000) {   // LDR/STR (unsigned immediate), integer
    const size = word >>> 30, opc = (word >>> 22) & 3, off = ((word >>> 10) & 0xfff) << size, load = opc !== 0, names = ['b', 'h', '', ''];
    return { text: `${load ? 'ldr' : 'str'}${size < 2 ? names[size] : ''} ${Z(rd, size === 3 || opc === 2)}, [${R(rn)}, #${off}]`, mem: { base: rn, off, load, rt: rd, size: 1 << size } };
  }
  if (((word & 0x3b200c00) >>> 0) === 0x38000000) { const size = word >>> 30, imm = ((word >>> 12) & 0x1ff) << 23 >> 23, load = ((word >>> 22) & 3) !== 0; return { text: `${load ? 'ldur' : 'stur'} ${Z(rd, size === 3)}, [${R(rn)}, #${imm}]`, mem: { base: rn, off: imm, load, rt: rd, size: 1 << size } }; }
  if (((word & 0x3a000000) >>> 0) === 0x28000000) { const sf = word >>> 31, imm = (((word >>> 15) & 0x7f) << 25 >> 25) * (sf ? 8 : 4), load = (word >>> 22) & 1, rt2 = (word >>> 10) & 31; return { text: `${load ? 'ldp' : 'stp'} ${Z(rd, sf)}, ${Z(rt2, sf)}, [${R(rn)}, #${imm}]`, mem: { base: rn, off: imm, load: !!load, rt: rd, size: sf ? 8 : 4 } }; }
  if (((word & 0xfffffc1f) >>> 0) === 0xd63f0000) return { text: `blr ${Z(rn)}`, branch: rn };
  if (((word & 0xfffffc1f) >>> 0) === 0xd61f0000) return { text: `br ${Z(rn)}`, branch: rn };
  if (((word & 0xfffffc1f) >>> 0) === 0xd65f0000) return { text: 'ret' };
  if (((word & 0x7c000000) >>> 0) === 0x14000000) { const imm = ((word & 0x3ffffff) << 6 >> 6) * 4; return { text: `${word >>> 31 ? 'bl' : 'b'} 0x${(at + imm).toString(16)}` }; }
  if (((word & 0x7f000000) >>> 0) === 0x11000000 || ((word & 0x7f000000) >>> 0) === 0x51000000) { const sf = word >>> 31, imm = ((word >>> 10) & 0xfff) << (((word >>> 22) & 1) * 12); return { text: `${word & 0x40000000 ? 'sub' : 'add'} ${R(rd, sf)}, ${R(rn, sf)}, #${imm}`, add: { rd, rn, imm, sub: !!(word & 0x40000000) } }; }
  if (((word & 0x7fe0ffe0) >>> 0) === 0x2a0003e0) { const sf = word >>> 31; return { text: `mov ${Z(rd, sf)}, ${Z((word >>> 16) & 31, sf)}`, mov: { rd, rm: (word >>> 16) & 31 } }; }
  if (((word & 0x7e000000) >>> 0) === 0x34000000) return { text: `${word & 0x01000000 ? 'cbnz' : 'cbz'} ${Z(rd, word >>> 31)}, 0x${(at + (((word >>> 5) & 0x7ffff) << 13 >> 11)).toString(16)}` };
  return { text: `.inst 0x${(word >>> 0).toString(16).padStart(8, '0')}` };
}

export function provenance(process, dyld, error, ctx = null) {
  const d = error?.details; if (!process || d?.kind !== 'arm64-segfault' || typeof d.address !== 'number') return null;
  const mem = process.memory, address = d.address, small = address >= 0 && address < SMALL;
  const thread = process.threads?.current, cpu = thread?.cpu ?? process.cpu, fetch = /instruction fetch/.test(error.message) && cpu.pc === address;
  const inLab = !fetch && cpu.pc >= 0x7f0000000000, faultPc = fetch || inLab ? null : cpu.pc - 4, word = at => { try { return mem.readU32(at); } catch { return null; } };
  const slot = a => dyld?.zeroSlots?.get(a) ?? null, out = { address, small, kind: fetch ? 'branch' : /write/.test(error.message) ? 'write' : 'read' };
  const causes = [];
  if (inLab) out.inLabFunction = { function: process.describe(cpu.pc), calledFrom: process.describe(Number(cpu.x[30]) - 4) };   // a lab function read through the pointer it was given
  // the code: the faulting instruction and the eight before it, decoded; the base register and its value; ADRP+LDR pairs that loaded a slot bound 0
  if (faultPc !== null) {
    const lines = [], pages = new Map();
    for (let at = faultPc - 32; at <= faultPc; at += 4) {
      const w = word(at); if (w === null) continue; const ins = decode(w, at);
      if (ins.adrp) pages.set(ins.adrp.rd, ins.adrp.page);
      if (ins.mem?.load && pages.has(ins.mem.base)) { const target = pages.get(ins.mem.base) + ins.mem.off, z = slot(target); if (z) causes.push({ certain: true, how: `${ins.text} at ${process.describe(at)} loaded the slot of ${z.symbol}`, ...z }); }
      lines.push(`${at === faultPc ? '=>' : '  '} ${process.describe(at)}: ${ins.text}`);
      if (at === faultPc && ins.mem) out.base = { register: `x${ins.mem.base}`, value: `0x${Number(cpu.x[ins.mem.base] ?? 0n).toString(16)}`, offset: ins.mem.off };
    }
    out.code = lines;
  } else if (fetch && cpu.lastIndirect !== undefined) {
    // a branch to NULL: the indirect branch that took it, and if it was a stub, the GOT slot the stub loaded
    const at = cpu.lastIndirect, lines = [];
    for (let a = at - 8; a <= at; a += 4) { const w = word(a); if (w !== null) lines.push(`${a === at ? '=>' : '  '} ${process.describe(a)}: ${decode(w, a).text}`); }
    out.code = lines;
    const ad = word(at - 8), ld = word(at - 4); if (ad !== null && ld !== null) { const A = decode(ad, at - 8), L = decode(ld, at - 4); if (A.adrp && L.mem?.load && L.mem.base === A.adrp.rd) { const z = slot(A.adrp.page + L.mem.off); if (z) causes.push({ certain: true, how: `the stub at ${process.describe(at - 8)} jumped through the slot of ${z.symbol}`, ...z }); } }
  }
  // lab functions that returned 0 recently, newest first
  const ring = process.zeroReturns ?? [], seq = process.hostSeq ?? 0;
  out.recentZeroReturns = ring.filter(Boolean).sort((a, b) => b.seq - a.seq).slice(0, 8).map(z => ({ function: z.tolerant ? `${z.tolerant.name} (missing, answered 0 in tolerant mode)` : process.hostNames[z.index], caller: process.describe(z.caller), labCallsAgo: seq - z.seq, thread: z.thread }));
  // a likely origin: a lab call that returned 0 shortly before the faulting instruction, in the same code (its call site at most 16 instructions before it)
  const near = faultPc === null || !small ? null : ring.filter(Boolean).sort((a, b) => b.seq - a.seq).find(z => z.caller < faultPc && faultPc - z.caller <= 64 && seq - z.seq <= 2);
  if (near) causes.push({ certain: false, how: `${near.tolerant ? near.tolerant.name : process.hostNames[near.index]}, called at ${process.describe(near.caller)} just before the fault, returned 0` });
  // weak imports bound NULL and classes nil, of the image that faulted; classes objc ignored
  const img = dyld?.imageAt(faultPc ?? cpu.lastIndirect ?? 0);
  out.zeroBound = dyld?.zeroSlots ? [...dyld.zeroSlots.values()].filter(z => !img || z.image === img.shortName).slice(0, 12) : [];
  out.ignoredClasses = dyld?.deferredClasses ? [...dyld.deferredClasses.values()].slice(0, 12).map(v => `${v.name} of ${v.image} (superclass ${v.missing.symbol})`) : [];
  // where it ran
  const fc = process.faultContext;
  out.thread = fc?.thread ?? (thread ? (thread.main ? 'main thread' : `thread ${thread.tid}`) : 'main thread');
  if (fc) out.during = [fc.initializer ? `${fc.initializer}, before main` : null, fc.onceBlock ? `inside ${fc.onceBlock}` : null, fc.queue ? `on the dispatch queue "${fc.queue}"` : null].filter(Boolean);
  else out.during = [dyld?.running ? `${dyld.running}, before main` : null, thread?.onceStack?.length ? `inside ${thread.onceStack.at(-1)()}` : null, ctx?.currentQueueLabel?.(process) ? `on the dispatch queue "${ctx.currentQueueLabel(process)}"` : null].filter(Boolean);
  // frames (x29 chain), image+offset only
  const frames = [`pc ${fetch ? `0x${address.toString(16)} (branched to from ${process.describe(Number(cpu.x[30]) - 4)})` : process.describe(faultPc ?? cpu.pc)}`, `lr ${process.describe(Number(cpu.x[30]))}`]; let fp = Number(cpu.x[29]);
  for (let i = 0; i < 16 && fp > 0x1000; i++) { let next, lr; try { next = mem.readPtr(fp); lr = mem.readPtr(fp + 8); } catch { break; } if (!lr || !dyld?.imageAt(lr)) break; frames.push(`#${i} ${process.describe(lr - 4)}`); if (next <= fp) break; fp = next; }   // up to the lab's own call into the guest
  out.frames = frames;
  out.causes = causes;
  const sure = causes.find(c => c.certain);
  out.named = sure ? `the NULL came from ${sure.symbol} of ${sure.library} (${sure.why}; imported by ${sure.image}), which the lab does not provide` : null;
  return out;
}
