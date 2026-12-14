// Read-only code intelligence & editable overlay service for iOS Mach-O apps (extensions & MCP):
//   - classes / classInfo / search (classes, methods, ivars/fields, Mach-O symbols, C strings)
//   - disassemble (ARM64 instruction decode with branch/symbol annotations)
//   - decompile (pseudo Swift/ObjC declaration + annotated disassembly with source lines [[line, method, addrHex]])
//   - listFiles / readFile / editFile / revertFile (bundle & container VFS overlay)
//   - editMethod (delegates to method-hooks.js for ARM64 { asm } or { returns } / { throws })
import {
  PluginQueryError,
  getClassIndex,
  createReader,
  runPluginQuery,
} from './plugin-queries.js?b=77e538f03d2631b79c4e49c3c5be7ec4ee8ab13d';
import { listAppMethods, resolveInvokableMethod, lookupSym } from './app-invoke.js?b=77e538f03d2631b79c4e49c3c5be7ec4ee8ab13d';
import { applyMethodHook } from './method-hooks.js?b=77e538f03d2631b79c4e49c3c5be7ec4ee8ab13d';
import { decode } from './provenance.js?b=77e538f03d2631b79c4e49c3c5be7ec4ee8ab13d';
import { utf8 } from '../engine/text.js?b=77e538f03d2631b79c4e49c3c5be7ec4ee8ab13d';
import { readSymbols } from './macho.js?b=77e538f03d2631b79c4e49c3c5be7ec4ee8ab13d';

const fail = (code, message) => new PluginQueryError(code, message);

function makeMatcher(raw) {
  const q = String(raw ?? '').trim();
  if (!q) return () => true;
  const re = /^\/(.+)\/([a-z]*)$/.exec(q);
  if (re) {
    let rx;
    try { rx = new RegExp(re[1], re[2].replace(/[^imsu]/g, '')); }
    catch { throw fail('bad-args', `Invalid regular expression: ${q}`); }
    return (s) => rx.test(s);
  }
  const lower = q.toLowerCase();
  return (s) => String(s).toLowerCase().includes(lower);
}

function resolveAddressForCode(process, args = {}) {
  if (args.address !== undefined && args.address !== null && args.address !== '') {
    const n = typeof args.address === 'number' ? args.address : Number(args.address);
    if (Number.isFinite(n) && n > 0x1000) return { address: n, className: args.className ?? null, method: args.method ?? null, signature: null };
    throw fail('bad-args', `Invalid instruction address: ${args.address}`);
  }
  if (args.symbol && !args.className) {
    const sym = String(args.symbol).trim();
    const addr = lookupSym(process, sym) || lookupSym(process, `_${sym}`);
    if (addr) return { address: addr, className: null, method: sym, signature: null };
    throw fail('not-found', `Symbol not found: ${sym}`);
  }
  if (args.className && args.method) {
    const { className, method } = resolveInvokableMethod(process, {
      className: args.className,
      method: args.method,
      signature: args.signature,
      forHook: true,
    });
    const addr = method.address || method.imp || 0;
    if (!addr) throw fail('unsupported', `${className}.${method.name} has no mapped guest code address.`);
    return { address: addr, className, method: method.name, signature: method.signature, declared: method };
  }
  throw fail('bad-args', 'Pass { className, method }, { symbol }, or { address }.');
}

function disassembleRange(process, startAddr, maxInstructions = 128) {
  const cap = Math.max(1, Math.min(512, Number(maxInstructions) || 128));
  const mem = process.memory;
  const out = [];
  let addr = startAddr;
  for (let i = 0; i < cap; i++, addr += 4) {
    if (!mem.contains(addr, 4)) break;
    let w;
    try { w = mem.readU32(addr); } catch { break; }
    const isBrk = ((w & 0xffe0001f) >>> 0) === 0xd4200000;
    const decoded = isBrk ? { text: `brk #${(w >>> 5) & 0xffff}` } : decode(w, addr);
    const comment = typeof decoded.target === 'number' && decoded.target > 0x1000
      ? process.describe(decoded.target)
      : '';
    out.push({
      offset: addr - startAddr,
      address: `0x${addr.toString(16)}`,
      word: `0x${w.toString(16).padStart(8, '0')}`,
      text: decoded.text,
      ...(comment ? { comment } : {}),
    });
    // Stop cleanly after an unconditional return instruction once we've left the prologue
    if (i > 0 && (w === 0xd65f03c0 || w === 0xd65f0fff || w === 0xd65f0bff)) break;
  }
  return out;
}

function searchCstrings(process, matchFn, includeLibraries, limit) {
  const results = [];
  const dyld = process.dyld;
  const mem = process.memory;
  if (!dyld?.images?.length) return results;
  for (const img of dyld.images) {
    if (results.length >= limit) break;
    const isLib = !img.main && /^\/(System|usr|Library)\//.test(img.path ?? '');
    if (!includeLibraries && isLib) continue;
    const secs = img.m?.segments?.flatMap((s) => s.sections ?? []) ?? [];
    for (const sec of secs) {
      if (results.length >= limit) break;
      if (sec.sectname !== '__cstring' && sec.sectname !== '__swift5_reflstr') continue;
      const base = (img.slide ?? 0) + (sec.addr ?? 0);
      const size = Math.min(sec.size ?? 0, 512 * 1024);
      if (!base || size <= 0 || !mem.contains(base, size)) continue;
      const bytes = mem.readBytes(base, size);
      let start = 0;
      for (let i = 0; i < bytes.length && results.length < limit; i++) {
        if (bytes[i] !== 0) continue;
        const len = i - start;
        if (len >= 3 && len <= 240) {
          let printable = true;
          for (let j = start; j < i; j++) {
            const b = bytes[j];
            if (b < 0x20 || b >= 0x7f) { printable = false; break; }
          }
          if (printable) {
            const str = utf8.decode(bytes.subarray(start, i));
            if (matchFn(str)) {
              results.push({
                kind: 'string',
                image: img.shortName,
                address: `0x${(base + start).toString(16)}`,
                value: str,
              });
            }
          }
        }
        start = i + 1;
      }
    }
  }
  return results;
}

export function runCodeService(process, op, args = {}, vfsCtx = null) {
  if (!process || !process.memory) throw fail('no-app', 'No app is running.');
  switch (op) {
    case 'methods':
      return listAppMethods(process, args);
    case 'classes':
    case 'listClasses':
      return runPluginQuery(process, 'classes', {
        match: args.match ?? args.query ?? '',
        includeLibraries: args.includeLibraries === true,
        limit: args.limit ?? 200,
      });

    case 'classInfo': {
      const name = String(args.className ?? '').trim();
      if (!name) throw fail('bad-args', 'Pass { className }.');
      const idx = getClassIndex(process);
      const clsList = idx.resolveByName(name);
      if (!clsList.length) throw fail('not-found', `Class not found: ${name}`);
      const cls = clsList.find((c) => !c.library) ?? clsList[0];
      const sup = cls.superAddr ? idx.byAddr.get(cls.superAddr)?.name ?? null : null;
      const meths = listAppMethods(process, {
        className: cls.name,
        inherited: args.inherited ?? 'direct',
        synthetic: args.synthetic !== false,
        limit: args.limit ?? 300,
      });
      let statics = {};
      try { statics = runPluginQuery(process, 'statics', { className: cls.name })?.fields ?? {}; } catch { /* ignore */ }
      return {
        className: cls.name,
        superclass: sup,
        image: cls.image ?? null,
        library: !!cls.library,
        isSwift: !!cls.isSwift,
        fields: (cls.ivars ?? []).map((i) => ({ name: i.name, type: i.type || 'Any', offset: i.offset })),
        properties: (cls.properties ?? []).map((p) => ({ name: p.name, attrs: p.attrs ?? '' })),
        methods: meths.methods,
        moreMethods: meths.more,
        statics,
      };
    }

    case 'search': {
      const q = String(args.query ?? args.match ?? '').trim();
      if (!q) throw fail('bad-args', 'Pass { query } to search.');
      const matchFn = makeMatcher(q);
      const kind = String(args.kind ?? 'all').toLowerCase();
      const includeLibraries = args.includeLibraries === true;
      const limit = Math.max(1, Math.min(300, Number(args.limit) || 80));
      const idx = getClassIndex(process);
      const hits = [];

      if (kind === 'all' || kind === 'class' || kind === 'classes' || kind === 'method' || kind === 'methods' || kind === 'field' || kind === 'fields') {
        const seenCls = new Set();
        for (const cls of idx.byAddr.values()) {
          if (hits.length >= limit) break;
          if (!includeLibraries && cls.library) continue;
          if (seenCls.has(cls.name)) continue;
          seenCls.add(cls.name);
          if ((kind === 'all' || kind === 'class' || kind === 'classes') && matchFn(cls.name)) {
            hits.push({ kind: 'class', className: cls.name, image: cls.image, isSwift: !!cls.isSwift });
          }
          if (kind === 'all' || kind === 'field' || kind === 'fields') {
            for (const iv of cls.ivars ?? []) {
              if (hits.length >= limit) break;
              if (matchFn(iv.name)) hits.push({ kind: 'field', className: cls.name, field: iv.name, type: iv.type || 'Any' });
            }
          }
          if (kind === 'all' || kind === 'method' || kind === 'methods') {
            try {
              const ms = listAppMethods(process, { className: cls.name, inherited: 'direct', limit: 200 });
              for (const m of ms.methods) {
                if (hits.length >= limit) break;
                if (matchFn(m.name) || (m.symbol && matchFn(m.symbol))) {
                  hits.push({ kind: 'method', className: cls.name, method: m.name, signature: m.signature, static: m.static });
                }
              }
            } catch { /* ignore */ }
          }
        }
      }

      if ((kind === 'all' || kind === 'symbol' || kind === 'symbols') && hits.length < limit && process.dyld?.images) {
        for (const img of process.dyld.images) {
          if (hits.length >= limit) break;
          const isLib = !img.main && /^\/(System|usr|Library)\//.test(img.path ?? '');
          if (!includeLibraries && isLib) continue;
          const syms = Array.isArray(img.m?.symbols)
            ? img.m.symbols
            : Array.isArray(img.m?.symtab)
              ? img.m.symtab
              : (img.m?.symtab && img.m?.bytes && img.m.symtab.symoff + 16 * img.m.symtab.nsyms <= img.m.bytes.length && img.m.symtab.stroff + img.m.symtab.strsize <= img.m.bytes.length
                ? readSymbols(img.m)
                : []);
          for (const s of syms) {
            if (hits.length >= limit) break;
            if (typeof s?.type === 'number' && (s.type & 0xe0) !== 0) continue; // skip STAB debug entries
            const sname = typeof s === 'string' ? s : s?.name;
            if (sname && matchFn(sname)) {
              const defined = typeof s?.type !== 'number' || (s.type & 0x0e) !== 0;
              const addr = defined && typeof s?.value === 'number' && s.value > 0 ? (img.slide ?? 0) + s.value : null;
              hits.push({ kind: 'symbol', image: img.shortName, symbol: sname, ...(addr ? { address: `0x${addr.toString(16)}` } : {}) });
            }
          }
        }
      }

      if ((kind === 'all' || kind === 'string' || kind === 'strings') && hits.length < limit) {
        hits.push(...searchCstrings(process, matchFn, includeLibraries, limit - hits.length));
      }

      return { query: q, count: hits.length, results: hits.slice(0, limit) };
    }

    case 'methods': {
      return listAppMethods(process, args);
    }

    case 'disassemble': {
      const target = resolveAddressForCode(process, args);
      const instructions = disassembleRange(process, target.address, args.maxInstructions ?? 128);
      return {
        className: target.className,
        method: target.method,
        signature: target.signature,
        entry: `0x${target.address.toString(16)}`,
        instructions,
      };
    }

    case 'decompile': {
      const className = String(args.className ?? '').trim();
      if (!className) throw fail('bad-args', 'Pass { className }.');
      const idx = getClassIndex(process);
      const clsList = idx.resolveByName(className);
      if (!clsList.length) throw fail('not-found', `Class not found: ${className}`);
      const cls = clsList.find((c) => !c.library) ?? clsList[0];
      const sup = cls.superAddr ? idx.byAddr.get(cls.superAddr)?.name ?? null : null;
      const methRes = listAppMethods(process, {
        className: cls.name,
        inherited: 'direct',
        synthetic: args.synthetic !== false,
        limit: 120,
      });
      const wantedMethod = args.method ? String(args.method).trim() : null;
      const wantedSig = args.signature ? String(args.signature).replace(/\s+/g, '') : null;
      const selected = wantedMethod
        ? methRes.methods.filter((m) => (m.name === wantedMethod || m.symbol === wantedMethod) && (!wantedSig || m.signature.replace(/\s+/g, '') === wantedSig))
        : methRes.methods.slice(0, 24);
      if (wantedMethod && !selected.length) throw fail('no-method', `Method ${wantedMethod} not found on ${cls.name}.`);

      const sourceLines = [];
      const lines = []; // [lineNumber, methodName, addressHex]
      const emit = (text, mName = null, addrHex = null) => {
        sourceLines.push(text);
        if (mName && addrHex) lines.push([sourceLines.length, mName, addrHex]);
      };
      emit(`// ${cls.image ?? 'App'} — ${cls.isSwift ? 'Swift' : 'Objective-C'} Mach-O disassembly view`);
      emit(`${cls.isSwift ? 'class' : '@interface'} ${cls.name}${sup ? ` : ${sup}` : ''} {`);
      for (const iv of (cls.ivars ?? []).slice(0, 64)) {
        emit(`  var ${iv.name}: ${iv.type || 'Any'} // offset +0x${iv.offset.toString(16)}`);
      }
      if ((cls.ivars?.length ?? 0) > 0 && selected.length > 0) emit('');

      for (const m of selected) {
        const params = (m.parameters ?? []).map((p, i) => `arg${i}: ${p}`).join(', ');
        const prefix = m.static ? 'static ' : '';
        emit(`  ${prefix}func ${m.name}(${params})${m.throws ? ' throws' : ''} -> ${m.returns ?? 'Void'} {`);
        let targetAddr = 0;
        try {
          const res = resolveInvokableMethod(process, { className: cls.name, method: m.name, signature: m.signature, forHook: true });
          targetAddr = res.method.address || res.method.imp || 0;
        } catch { /* ignore */ }
        if (targetAddr && process.memory.contains(targetAddr, 4)) {
          const insns = disassembleRange(process, targetAddr, wantedMethod ? 160 : 28);
          for (const insn of insns) {
            const cmt = insn.comment ? `  ; ${insn.comment}` : '';
            emit(`    ${insn.address}: ${insn.text}${cmt}`, m.name, insn.address);
          }
          if (!wantedMethod && insns.length >= 28) emit(`    // … (disassemble "${m.name}" for full body)`);
        } else {
          emit(`    // (external or abstract IMP)`);
        }
        emit(`  }`);
        emit('');
      }
      emit('}');

      return {
        className: cls.name,
        method: wantedMethod,
        source: sourceLines.join('\n'),
        lines,
      };
    }

    case 'listFiles': {
      if (!vfsCtx?.listFiles) throw fail('unsupported', 'Bundle file listing is unavailable.');
      return { files: vfsCtx.listFiles(args) };
    }
    case 'readFile': {
      if (!vfsCtx?.readFile) throw fail('unsupported', 'Bundle file reading is unavailable.');
      return vfsCtx.readFile(args);
    }
    case 'editFile': {
      if (!vfsCtx?.editFile) throw fail('unsupported', 'Bundle file editing is unavailable.');
      return vfsCtx.editFile(args);
    }
    case 'revertFile': {
      if (!vfsCtx?.revertFile) throw fail('unsupported', 'Bundle file revert is unavailable.');
      return vfsCtx.revertFile(args);
    }
    case 'editMethod': {
      return applyMethodHook(process, args);
    }
    default:
      throw fail('bad-args', `Unknown code service operation: ${op}`);
  }
}
