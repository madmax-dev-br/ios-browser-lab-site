// Read-only code intelligence & editable overlay service for iOS Mach-O apps (Code Explorer, extensions & MCP):
//   - classes / classInfo / search (ObjC classes, Swift classes/structs/enums, methods, ivars/fields, Mach-O symbols, C strings)
//   - disassemble (ARM64 instruction decode with branch/call/symbol annotations)
//   - decompile (readable Swift/ObjC outline + annotated ARM64 disassembly with source lines [[line, method, addrHex]])
//   - addressInfo (map a runtime PC back to class/method/image/symbol for debugger navigation)
//   - listFiles / readFile / editFile / revertFile (bundle & container VFS overlay)
//   - editMethod (delegates to method-hooks.js for ARM64 { asm } or { returns } / { throws })
import {
  PluginQueryError,
  getClassIndex,
  runPluginQuery,
} from './plugin-queries.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { listAppMethods, resolveInvokableMethod, lookupSym } from './app-invoke.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { applyMethodHook } from './method-hooks.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { decode } from './provenance.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { utf8 } from '../engine/text.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';
import { readSymbols } from './macho.js?b=4ba7656c39faa9ea2aed1ead3bedadf48162b2a2';

const fail = (code, message) => new PluginQueryError(code, message);

const NON_CODE_SWIFT_SUFFIX = /(?:Mn|Ma|MN|Mf|Mm|MF|MV|MXM|WV|WP|Wvd|Mc|Mp|TL|M[RdLl]|H[nrc]|_WZ|_Wz|W[lL]|WO[chy]|WT|w[A-Za-z]{2}|fA\d*_)$/;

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

/** Extracts CamelCase / underscore-delimited words (>= 2 chars) matching Swift 5 mangling word-substitution table. */
function pushSwiftWords(id, words) {
  let i = 0;
  const n = id.length;
  const isUpper = (c) => c >= 'A' && c <= 'Z';
  const isLower = (c) => c >= 'a' && c <= 'z';
  const isDigit = (c) => c >= '0' && c <= '9';
  while (i < n) {
    while (i < n && id[i] === '_') i++;
    if (i >= n) break;
    const start = i;
    if (isDigit(id[i])) {
      while (i < n && isDigit(id[i])) i++;
    } else if (isUpper(id[i])) {
      i++;
      if (i < n && isUpper(id[i])) {
        while (i < n && isUpper(id[i])) i++;
        if (i < n && isLower(id[i])) i--;
      } else {
        while (i < n && isLower(id[i])) i++;
      }
    } else if (isLower(id[i])) {
      while (i < n && isLower(id[i])) i++;
    } else {
      i++;
    }
    if (i - start >= 2) words.push(id.slice(start, i));
  }
}

/** Reads one Swift 5 mangled identifier (plain `<len><chars>` or `0`-prefixed word-substituted) at `state.pos`. */
function readSwiftIdentifier(str, state, words) {
  const isDigit = (c) => c >= '0' && c <= '9';
  if (state.pos >= str.length || !isDigit(str[state.pos])) return null;
  if (str[state.pos] !== '0') {
    let digits = '';
    while (state.pos < str.length && isDigit(str[state.pos])) digits += str[state.pos++];
    const len = Number(digits);
    if (!(len > 0) || state.pos + len > str.length) return null;
    const id = str.slice(state.pos, state.pos + len);
    state.pos += len;
    pushSwiftWords(id, words);
    return id;
  }
  // Word-substituted identifier starting with '0'
  state.pos++; // consume leading '0'
  let out = '';
  let hasWordSubsts = true;
  while (state.pos < str.length) {
    const ch = str[state.pos];
    if (ch === '0') {
      state.pos++;
      return out || null;
    }
    if (isDigit(ch)) {
      let digits = '';
      while (state.pos < str.length && isDigit(str[state.pos])) digits += str[state.pos++];
      const len = Number(digits);
      if (!(len > 0) || state.pos + len > str.length) return null;
      const chunk = str.slice(state.pos, state.pos + len);
      state.pos += len;
      out += chunk;
      pushSwiftWords(chunk, words);
      if (!hasWordSubsts) return out;
      continue;
    }
    if (hasWordSubsts && ch >= 'a' && ch <= 'z') {
      const idx = ch.charCodeAt(0) - 97;
      if (idx >= words.length) return null;
      out += words[idx];
      state.pos++;
      continue;
    }
    if (hasWordSubsts && ch >= 'A' && ch <= 'Z') {
      const idx = ch.charCodeAt(0) - 65;
      if (idx >= words.length) return null;
      out += words[idx];
      state.pos++;
      hasWordSubsts = false;
      continue;
    }
    return null;
  }
  return out || null;
}

/**
 * Decodes the owning Swift module + nominal type path from a Swift 5 mangled symbol (including word-substituted names
 * like `_$s10LabCounter0B4ViewV4bodyQrvg` -> `{ owner: 'LabCounter.CounterView', tail: '4bodyQrvg', words }`).
 */
function decodeSwiftSymbolOwner(sym) {
  let start = 0;
  if (sym.startsWith('_$s')) start = 3;
  else if (sym.startsWith('$s')) start = 2;
  else if (sym.startsWith('_$S')) start = 3;
  else if (sym.startsWith('$S')) start = 2;
  else return null;

  const state = { pos: start };
  const words = [];
  const mod = readSwiftIdentifier(sym, state, words);
  if (!mod) return null;

  // Read one or more nominal type segments (`<id>[CVO]`)
  const parts = [mod];
  let lastOwner = null;
  let lastTailPos = state.pos;
  while (parts.length < 5) {
    const saved = state.pos;
    const savedWordsLen = words.length;
    const seg = readSwiftIdentifier(sym, state, words);
    if (!seg) { state.pos = saved; words.length = savedWordsLen; break; }
    const kind = sym[state.pos];
    if (kind === 'C' || kind === 'V' || kind === 'O') {
      state.pos++;
      parts.push(seg);
      lastOwner = parts.join('.');
      lastTailPos = state.pos;
    } else {
      state.pos = saved;
      words.length = savedWordsLen;
      break;
    }
  }
  if (!lastOwner) return null;
  return {
    owner: lastOwner,
    module: mod,
    parts,
    tail: sym.slice(lastTailPos),
    words,
  };
}

/** Extracts a concise human-readable member name from a Swift 5 mangled symbol after its `Module.Type[CVO]` prefix. */
function parseSwiftMemberTail(tail, sym, words = []) {
  if (!tail || NON_CODE_SWIFT_SUFFIX.test(tail)) return null;
  const state = { pos: 0 };
  const localWords = words.slice();
  const peek = (k = 0) => tail[state.pos + k] ?? '';
  const isDigit = (c) => c >= '0' && c <= '9';
  const readId = () => readSwiftIdentifier(tail, state, localWords);

  // Skip extension marker (`<mod>E` or `E`)
  if (isDigit(peek())) {
    const saved = state.pos, wl = localWords.length;
    const maybeMod = readId();
    if (maybeMod && peek() === 'E') state.pos++;
    else { state.pos = saved; localWords.length = wl; }
  } else if (peek() === 'E') {
    state.pos++;
  }

  // Skip optional leading private file discriminator (`33_HEXLL`)
  const skipPrivateDisc = () => {
    if (!isDigit(peek())) return false;
    const saved = state.pos, wl = localWords.length;
    const id = readId();
    if (id && id.startsWith('_') && peek() === 'L' && peek(1) === 'L') { state.pos += 2; return true; }
    state.pos = saved; localWords.length = wl;
    return false;
  };
  skipPrivateDisc();

  const member = readId();
  if (member) skipPrivateDisc(); // Swift puts fileprivate discriminator AFTER member name (`5count33_HEXLL...`)

  const rest = tail.slice(state.pos);
  const closureMatches = [...tail.matchAll(/f[Uu](\d*)_/g)];
  const isClosure = closureMatches.length > 0;
  const isThunk = /(?:TA|Ta|To|TW|Tj|TR|Tr)$/.test(tail);
  const isStatic = /Z(?:[A-Z]|$)/.test(rest);

  // Distinguish nested closures cleanly (e.g. body -> closure #1, action closure #2)
  let closureSuffix = '';
  if (isClosure) {
    const isAction = /yyScMYccfU|yyccfU/.test(tail);
    const nums = closureMatches.map((m) => (Number(m[1] || 0)) + 1);
    const tag = nums.join('.');
    closureSuffix = isAction ? ` (action #${tag})` : ` (closure #${tag})`;
  }

  if (member) {
    let accessor = null;
    if (/v[gG](?:[A-Z]|$)/.test(rest) || /vg$/.test(rest) || /Qrvg/.test(rest) || rest.includes('vg')) accessor = 'getter';
    else if (/v[sS](?:[A-Z]|$)/.test(rest) || rest.includes('vs')) accessor = 'setter';
    else if (/v[iI](?:[A-Z]|$)/.test(rest) || rest.endsWith('vi')) accessor = 'init';
    else if (/vM(?:[A-Z]|$)/.test(rest)) accessor = 'modify';
    else if (/vW(?:[A-Z]|$)/.test(rest)) accessor = 'didSet';
    else if (/vw(?:[A-Z]|$)/.test(rest)) accessor = 'willSet';
    else if (/f[Cc]/.test(rest) && !isClosure) accessor = 'init';
    const label = accessor === 'init' && !member.startsWith('_') && !rest.endsWith('vi') ? `init(${member}:)${closureSuffix}`
      : accessor === 'init' && rest.endsWith('vi') ? `${member}.defaultValue`
      : accessor && !isClosure ? `${member}.${accessor}`
      : `${member}${closureSuffix}`;
    return { name: member, displayName: label, accessor: rest.endsWith('vi') ? 'getter' : accessor, isClosure, isThunk, isStatic, symbol: sym };
  }
  if (/^(?:AC)?[A-Za-z0-9_]*f[Cc]/.test(tail)) {
    return { name: 'init', displayName: `init${closureSuffix}`, accessor: 'init', isClosure, isThunk, isStatic: false, symbol: sym };
  }
  if (/^fD/.test(tail)) {
    return { name: 'deinit', displayName: 'deinit', accessor: 'deinit', isClosure: false, isThunk, isStatic: false, symbol: sym };
  }
  return null;
}

/** Indexes all defined code symbols in loaded non-system images (plus requested image) for fast class method discovery. */
function getDefinedSymbolsIndex(process) {
  const dyld = process.dyld;
  const imgCount = dyld?.images?.length ?? 0;
  if (process._codeServiceSymIndex && process._codeServiceSymIndex.imgCount === imgCount) {
    return process._codeServiceSymIndex;
  }
  const entries = [];
  for (const img of dyld?.images ?? []) {
    const isLib = !img.main && /^\/(System|usr|Library)\//.test(img.path ?? '');
    if (isLib) continue;
    const symtab = img.m?.symtab;
    const bytes = img.m?.bytes;
    if (!symtab || !bytes) continue;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const strEnd = symtab.stroff + symtab.strsize;
    if (symtab.symoff + 16 * symtab.nsyms > bytes.length || strEnd > bytes.length) continue;
    const textSeg = img.m?.segments?.find((s) => s.name === '__TEXT');
    const textSec = textSeg?.sections?.find((s) => (s.name ?? s.sectname) === '__text');
    const textStart = textSec ? textSec.addr : (textSeg ? textSeg.vmaddr : 0);
    const textEnd = textSec ? textSec.addr + textSec.size : (textSeg ? textSeg.vmaddr + textSeg.vmsize : Infinity);
    for (let i = 0, off = symtab.symoff; i < symtab.nsyms; i++, off += 16) {
      const nType = bytes[off + 4];
      if ((nType & 0xe0) !== 0 || (nType & 0x0e) !== 0x0e) continue; // defined in section
      const strx = dv.getUint32(off, true);
      if (!strx) continue;
      const vmaddr = Number(dv.getBigUint64(off + 8, true));
      if (!vmaddr || vmaddr < textStart || vmaddr >= textEnd) continue;
      let end = symtab.stroff + strx;
      while (end < strEnd && bytes[end] !== 0) end++;
      const name = utf8.decode(bytes.subarray(symtab.stroff + strx, end));
      if (!name) continue;
      const decoded = decodeSwiftSymbolOwner(name);
      entries.push({
        name,
        owner: decoded?.owner ?? null,
        tail: decoded?.tail ?? null,
        words: decoded?.words ?? null,
        vmaddr,
        address: vmaddr + (img.slide ?? 0),
        image: img.shortName ?? null,
        imagePath: img.path ?? null,
      });
    }
  }
  const byOwner = new Map();
  for (const e of entries) {
    if (!e.owner) continue;
    let list = byOwner.get(e.owner);
    if (!list) { list = []; byOwner.set(e.owner, list); }
    list.push(e);
  }
  const index = { imgCount, entries, byOwner };
  process._codeServiceSymIndex = index;
  return index;
}

/** Collects all executable methods/getters/closures belonging to `cls` (ObjC + Swift typed + raw Swift symtab entries). */
function collectAllMethodsForType(process, cls) {
  const out = [];
  const seenAddr = new Set();
  const seenKey = new Set();
  const dyld = process.dyld;

  const imgOfAddr = (addr) => {
    const img = dyld?.imageAt?.(addr) ?? null;
    return img ? { imagePath: img.path, image: img.shortName, vmaddr: addr - (img.slide ?? 0) } : { imagePath: cls.imagePath ?? null, image: cls.image ?? null, vmaddr: null };
  };

  // 1. Typed ObjC & Swift methods via app-invoke
  try {
    const methRes = listAppMethods(process, {
      className: cls.name,
      inherited: 'direct',
      synthetic: true,
      limit: 200,
    });
    for (const m of methRes.methods ?? []) {
      let addr = 0;
      try {
        const res = resolveInvokableMethod(process, { className: cls.name, method: m.name, signature: m.signature, forHook: true });
        addr = res.method.address || res.method.imp || 0;
      } catch {
        if (m.symbol) addr = lookupSym(process, m.symbol) || 0;
      }
      const loc = addr ? imgOfAddr(addr) : { imagePath: cls.imagePath ?? null, image: cls.image ?? null, vmaddr: null };
      const key = `${m.name}|${m.signature}|${addr}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      if (addr) seenAddr.add(addr);
      out.push({
        name: m.name,
        displayName: m.name,
        signature: m.signature || '()->Void',
        parameters: m.parameters ?? [],
        returns: m.returns ?? 'Void',
        static: !!m.static,
        throws: !!m.throws,
        async: !!m.async,
        kind: m.kind || (cls.isSwift ? 'swift' : 'objc'),
        symbol: m.symbol ?? null,
        address: addr ? `0x${addr.toString(16)}` : null,
        addressNum: addr || 0,
        vmaddr: loc.vmaddr,
        imagePath: loc.imagePath,
        hasCode: !!addr && process.memory.contains(addr, 4),
      });
    }
  } catch { /* pure Swift types with only complex methods (like `var body: some View`) fall through below */ }

  // 2. All Swift symbols on this type (catches `body.getter`, `init`, closures, word-substituted types, protocol witnesses)
  const symIdx = getDefinedSymbolsIndex(process);
  const ownedEntries = symIdx.byOwner.get(cls.name) ?? [];
  if (ownedEntries.length) {
    const nonThunks = [];
    const thunks = [];
    for (const entry of ownedEntries) {
      if (seenAddr.has(entry.address)) continue;
      const parsed = parseSwiftMemberTail(entry.tail, entry.name, entry.words ?? []);
      if (!parsed) continue;
      const rec = {
        name: parsed.displayName,
        displayName: parsed.displayName,
        signature: parsed.accessor === 'getter' ? '() -> some'
          : parsed.accessor === 'setter' ? '(newValue) -> Void'
          : parsed.accessor === 'init' ? '(...)'
          : '(...)',
        parameters: [],
        returns: parsed.accessor === 'getter' ? 'some' : 'Void',
        static: parsed.isStatic,
        throws: false,
        async: false,
        kind: 'swift',
        accessor: parsed.accessor,
        isClosure: parsed.isClosure,
        isThunk: parsed.isThunk,
        symbol: entry.name,
        address: `0x${entry.address.toString(16)}`,
        addressNum: entry.address,
        vmaddr: entry.vmaddr,
        imagePath: entry.imagePath,
        hasCode: process.memory.contains(entry.address, 4),
      };
      if (parsed.isThunk) thunks.push(rec);
      else nonThunks.push(rec);
    }
    for (const r of [...nonThunks, ...thunks.slice(0, 12)]) {
      if (seenAddr.has(r.addressNum)) continue;
      seenAddr.add(r.addressNum);
      out.push(r);
    }
  }

  // Sort: `body.getter` / non-closure methods first, then closures, then thunks
  const rank = (m) => (m.name === 'body.getter' || m.name === 'body' ? 0 : m.isThunk ? 3 : m.isClosure ? 2 : 1);
  out.sort((a, b) => rank(a) - rank(b) || a.displayName.localeCompare(b.displayName));
  return out;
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
    try {
      const { className, method } = resolveInvokableMethod(process, {
        className: args.className,
        method: args.method,
        signature: args.signature,
        forHook: true,
      });
      const addr = method.address || method.imp || 0;
      if (addr) return { address: addr, className, method: method.name, signature: method.signature, declared: method };
    } catch { /* fallback to Swift symbol lookup on the class */ }
    const idx = getClassIndex(process);
    const clsList = idx.resolveByName(args.className);
    const cls = clsList.find((c) => !c.library) ?? clsList[0];
    if (cls) {
      const all = collectAllMethodsForType(process, cls);
      const hit = all.find((m) => m.name === args.method || m.displayName === args.method || m.symbol === args.method);
      if (hit?.addressNum) return { address: hit.addressNum, className: cls.name, method: hit.displayName, signature: hit.signature };
    }
    throw fail('not-found', `Method ${args.method} not found on ${args.className}.`);
  }
  throw fail('bad-args', 'Pass { className, method }, { symbol }, or { address }.');
}

function tryReadCString(mem, addr, maxLen = 80) {
  if (!addr || addr < 0x10000 || !mem.contains(addr, 3)) return null;
  let len = 0;
  while (len < maxLen && mem.contains(addr + len, 1)) {
    const b = mem.byte(addr + len);
    if (b === 0) break;
    if (b < 0x20 || b >= 0x7f) return null;
    len++;
  }
  if (len < 2 || len >= maxLen) return null;
  return utf8.decode(mem.bytes(addr, len).slice());
}

function disassembleRange(process, startAddr, maxInstructions = 128) {
  const cap = Math.max(1, Math.min(512, Number(maxInstructions) || 128));
  const mem = process.memory;
  const out = [];
  const adrpPages = new Map(); // reg -> page
  let addr = startAddr;
  for (let i = 0; i < cap; i++, addr += 4) {
    if (!mem.contains(addr, 4)) break;
    let w;
    try { w = mem.readU32(addr); } catch { break; }
    const decoded = decode(w, addr);
    let comment = '';
    let resolvedTarget = null;
    if (decoded.adrp) {
      adrpPages.set(decoded.adrp.rd, decoded.adrp.page);
    } else if (decoded.add && !decoded.add.sub && adrpPages.has(decoded.add.rn)) {
      const ea = adrpPages.get(decoded.add.rn) + decoded.add.imm;
      resolvedTarget = ea;
      const str = tryReadCString(mem, ea);
      if (str) comment = `"${str}"`;
      else comment = process.describe(ea);
      adrpPages.delete(decoded.add.rd);
    } else if (decoded.mem && decoded.mem.load && adrpPages.has(decoded.mem.base)) {
      const ea = adrpPages.get(decoded.mem.base) + decoded.mem.off;
      resolvedTarget = ea;
      comment = process.describe(ea);
      adrpPages.delete(decoded.mem.rt);
    } else if (typeof decoded.target === 'number' && decoded.target > 0x1000 && !decoded.adrp) {
      resolvedTarget = decoded.target;
      comment = process.describe(decoded.target);
    }
    out.push({
      offset: addr - startAddr,
      address: `0x${addr.toString(16)}`,
      addressNum: addr,
      word: `0x${w.toString(16).padStart(8, '0')}`,
      text: decoded.text,
      ...(decoded.isCall ? { isCall: true } : {}),
      ...(resolvedTarget ? { target: `0x${resolvedTarget.toString(16)}` } : {}),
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
    const secs = img.m?.sections ?? img.m?.segments?.flatMap((s) => s.sections ?? []) ?? [];
    for (const sec of secs) {
      if (results.length >= limit) break;
      const sname = sec.name ?? sec.sectname ?? '';
      if (sname !== '__cstring' && sname !== '__swift5_reflstr') continue;
      const base = (img.slide ?? 0) + (sec.addr ?? 0);
      const size = Math.min(sec.size ?? 0, 512 * 1024);
      if (!base || size <= 0 || !mem.contains(base, size)) continue;
      const bytes = mem.bytes(base, size).slice();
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

function resolveType(process, name) {
  const idx = getClassIndex(process);
  const clsList = idx.resolveByName(name);
  if (clsList.length) return { idx, cls: clsList.find((c) => !c.library) ?? clsList[0] };
  // Also allow resolving Swift contexts known only via symbols
  const symIdx = getDefinedSymbolsIndex(process);
  const prefixes = swiftContextPrefixes(name);
  if (prefixes.length) {
    const hit = symIdx.entries.find((e) => prefixes.some((p) => e.name.startsWith(p)));
    if (hit) {
      return {
        idx,
        cls: {
          addr: 0, rawName: name, name, superAddr: 0, instanceSize: 0, isSwift: true, kind: 'struct',
          ivars: [], properties: [], methods: [], classMethods: [], image: hit.image, imagePath: hit.imagePath, library: false,
        },
      };
    }
  }
  throw fail('not-found', `Class or type not found: ${name}`);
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
        limit: args.limit ?? 500,
      });

    case 'classInfo': {
      const name = String(args.className ?? '').trim();
      if (!name) throw fail('bad-args', 'Pass { className }.');
      const { idx, cls } = resolveType(process, name);
      const sup = cls.superAddr ? idx.byAddr.get(cls.superAddr)?.name ?? null : null;
      const methods = collectAllMethodsForType(process, cls);
      let statics = {};
      try { statics = runPluginQuery(process, 'statics', { className: cls.name })?.fields ?? {}; } catch { /* ignore */ }
      return {
        className: cls.name,
        kind: cls.kind || (cls.isSwift ? 'class' : 'objc-class'),
        superclass: sup,
        image: cls.image ?? null,
        imagePath: cls.imagePath ?? null,
        library: !!cls.library,
        isSwift: !!cls.isSwift,
        fields: (cls.ivars ?? []).map((i) => ({ name: i.name, type: i.type || 'Any', offset: i.offset })),
        properties: (cls.properties ?? []).map((p) => ({ name: p.name, attrs: p.attrs ?? '' })),
        methods,
        moreMethods: 0,
        statics,
      };
    }

    case 'search': {
      const q = String(args.query ?? args.match ?? '').trim();
      if (!q) throw fail('bad-args', 'Pass { query } to search.');
      const matchFn = makeMatcher(q);
      const kind = String(args.kind ?? 'all').toLowerCase();
      const includeLibraries = args.includeLibraries === true;
      const limit = Math.max(1, Math.min(300, Number(args.limit) || 100));
      const idx = getClassIndex(process);
      const hits = [];

      if (kind === 'all' || kind === 'class' || kind === 'classes' || kind === 'method' || kind === 'methods' || kind === 'field' || kind === 'fields') {
        const allTypes = [];
        const seenCls = new Set();
        for (const cls of idx.byAddr.values()) {
          if (!includeLibraries && cls.library) continue;
          if (seenCls.has(cls.name)) continue;
          seenCls.add(cls.name);
          allTypes.push(cls);
        }
        for (const desc of idx.swiftDescs.values()) {
          if (!desc?.name || seenCls.has(desc.name)) continue;
          const info = idx.swiftDescAsInfo(desc);
          if (!includeLibraries && info.library) continue;
          seenCls.add(info.name);
          allTypes.push(info);
        }

        for (const cls of allTypes) {
          if (hits.length >= limit) break;
          if ((kind === 'all' || kind === 'class' || kind === 'classes') && matchFn(cls.name)) {
            hits.push({ kind: 'class', className: cls.name, typeKind: cls.kind || (cls.isSwift ? 'class' : 'objc'), image: cls.image, isSwift: !!cls.isSwift });
          }
          if (kind === 'all' || kind === 'field' || kind === 'fields') {
            for (const iv of cls.ivars ?? []) {
              if (hits.length >= limit) break;
              if (matchFn(iv.name)) hits.push({ kind: 'field', className: cls.name, field: iv.name, type: iv.type || 'Any' });
            }
          }
          if ((kind === 'all' || kind === 'method' || kind === 'methods') && !cls.library) {
            try {
              const ms = collectAllMethodsForType(process, cls);
              for (const m of ms) {
                if (hits.length >= limit) break;
                if (matchFn(m.displayName) || matchFn(m.name) || (m.symbol && matchFn(m.symbol))) {
                  hits.push({ kind: 'method', className: cls.name, method: m.displayName, signature: m.signature, address: m.address, symbol: m.symbol, static: m.static });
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
            if (typeof s?.type === 'number' && (s.type & 0xe0) !== 0) continue;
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

    case 'disassemble': {
      const target = resolveAddressForCode(process, args);
      const instructions = disassembleRange(process, target.address, args.maxInstructions ?? 160);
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
      const { idx, cls } = resolveType(process, className);
      const sup = cls.superAddr ? idx.byAddr.get(cls.superAddr)?.name ?? null : null;
      const allMethods = collectAllMethodsForType(process, cls);
      const wantedMethod = args.method ? String(args.method).trim() : null;
      const wantedSig = args.signature ? String(args.signature).replace(/\s+/g, '') : null;
      const selected = wantedMethod
        ? allMethods.filter((m) => (m.displayName === wantedMethod || m.name === wantedMethod || m.symbol === wantedMethod) && (!wantedSig || m.signature.replace(/\s+/g, '') === wantedSig))
        : allMethods.slice(0, 48);
      if (wantedMethod && !selected.length) throw fail('no-method', `Method ${wantedMethod} not found on ${cls.name}.`);

      const kw = cls.isSwift ? (cls.kind === 'struct' ? 'struct' : cls.kind === 'enum' ? 'enum' : 'class') : '@interface';
      const sourceLines = [];
      const lines = []; // [1-based lineNumber, methodName, addressHex]
      const pseudoLines = [];
      const pseudoLineMap = []; // [1-based lineNumber, methodName, addressHex]
      const methodsMeta = [];

      const emitAsm = (text, mName = null, addrHex = null) => {
        sourceLines.push(text);
        if (mName && addrHex) lines.push([sourceLines.length, mName, addrHex]);
      };
      const emitPseudo = (text, mName = null, addrHex = null) => {
        pseudoLines.push(text);
        if (mName && addrHex) pseudoLineMap.push([pseudoLines.length, mName, addrHex]);
      };

      const hdr1 = `// ${cls.image ?? 'App'} — ${cls.isSwift ? 'Swift' : 'Objective-C'} ${kw} (click gutter to set breakpoint)`;
      const hdr2 = `${kw} ${cls.name}${sup ? ` : ${sup}` : ''} {`;
      emitAsm(hdr1); emitAsm(hdr2);
      emitPseudo(hdr1); emitPseudo(hdr2);

      for (const iv of (cls.ivars ?? []).slice(0, 64)) {
        const line = `    var ${iv.name}: ${iv.type || 'Any'}  // +0x${(iv.offset ?? 0).toString(16)}`;
        emitAsm(line);
        emitPseudo(line);
      }
      if ((cls.ivars?.length ?? 0) > 0 && selected.length > 0) { emitAsm(''); emitPseudo(''); }
      if (!selected.length) {
        emitAsm('    // No directly mapped methods found in symbol table for this type.');
        emitPseudo('    // No directly mapped methods found in symbol table for this type.');
      }

      for (const m of selected) {
        const params = (m.parameters ?? []).map((p, i) => `arg${i}: ${p}`).join(', ');
        const prefix = m.static ? 'static ' : '';
        const decl = m.accessor === 'getter'
          ? `    ${prefix}var ${m.displayName.replace(/\.getter$/, '')}: ${m.returns || 'some'} {  // get @ ${m.address ?? 'external'}`
          : m.accessor === 'setter'
            ? `    ${prefix}set ${m.displayName.replace(/\.setter$/, '')}(newValue) {  // ${m.address ?? 'external'}`
            : m.accessor === 'init'
              ? `    ${prefix}${m.displayName.startsWith('init') ? m.displayName : `init(${params})`} {  // ${m.address ?? 'external'}`
              : `    ${prefix}func ${m.displayName}(${params})${m.throws ? ' throws' : ''}${m.returns && m.returns !== 'Void' ? ` -> ${m.returns}` : ''} {  // ${m.address ?? 'external'}`;

        const asmStart = sourceLines.length + 1;
        const pseudoStart = pseudoLines.length + 1;
        emitAsm(decl, m.displayName, m.address);
        emitPseudo(decl, m.displayName, m.address);

        const targetAddr = m.addressNum || 0;
        const callsSeen = [];
        const stringsSeen = [];
        if (targetAddr && process.memory.contains(targetAddr, 4)) {
          const insns = disassembleRange(process, targetAddr, wantedMethod ? 160 : 40);
          for (const insn of insns) {
            const cmt = insn.comment ? `  ; ${insn.comment}` : '';
            emitAsm(`        ${insn.address}: ${insn.text}${cmt}`, m.displayName, insn.address);
            if (insn.isCall && insn.comment && callsSeen.length < 10) {
              callsSeen.push({ addr: insn.address, target: insn.comment });
            } else if (insn.comment?.startsWith('"') && stringsSeen.length < 6 && !stringsSeen.includes(insn.comment)) {
              stringsSeen.push(insn.comment);
            }
          }
          if (!wantedMethod && insns.length >= 40) emitAsm(`        // … (${insns.length}+ instructions — click method for full disassembly)`);

          // Readable pseudo-source body showing calls & string references with exact PCs for breakpoints
          if (stringsSeen.length) {
            emitPseudo(`        // strings: ${stringsSeen.join(', ')}`);
          }
          if (callsSeen.length) {
            for (const c of callsSeen) {
              emitPseudo(`        call ${c.target}`, m.displayName, c.addr);
            }
          } else {
            emitPseudo(`        // ${insns.length} ARM64 instructions at ${m.address}`, m.displayName, m.address);
          }
        } else {
          emitAsm('        // (external or abstract IMP)');
          emitPseudo('        // (external or abstract IMP)');
        }
        emitAsm('    }');
        emitAsm('');
        emitPseudo('    }');
        emitPseudo('');

        methodsMeta.push({
          name: m.displayName,
          rawName: m.name,
          signature: m.signature,
          symbol: m.symbol,
          address: m.address,
          vmaddr: m.vmaddr,
          imagePath: m.imagePath,
          hasCode: m.hasCode,
          static: m.static,
          kind: m.kind,
          startLine: asmStart,
          endLine: sourceLines.length - 1,
          pseudoStartLine: pseudoStart,
          pseudoEndLine: pseudoLines.length - 1,
        });
      }
      emitAsm('}');
      emitPseudo('}');

      return {
        className: cls.name,
        kind: cls.kind || (cls.isSwift ? 'class' : 'objc-class'),
        image: cls.image ?? null,
        imagePath: cls.imagePath ?? null,
        superclass: sup,
        isSwift: !!cls.isSwift,
        method: wantedMethod,
        source: sourceLines.join('\n'),
        lines,
        pseudoSource: pseudoLines.join('\n'),
        pseudoLines: pseudoLineMap,
        methods: methodsMeta,
      };
    }

    case 'addressInfo': {
      const addr = Number(args.address);
      if (!Number.isFinite(addr) || addr <= 0) throw fail('bad-args', 'Pass { address }.');
      const img = process.dyld?.imageAt?.(addr) ?? null;
      const where = process.describe(addr);
      let className = null;
      let method = null;
      const symMatch = /\(([^+)]+)(?:\+0x[0-9a-f]+)?\)/.exec(where ?? '');
      if (symMatch) {
        const sym = symMatch[1];
        const decoded = decodeSwiftSymbolOwner(sym);
        if (decoded) {
          className = decoded.owner;
          method = parseSwiftMemberTail(decoded.tail, sym, decoded.words)?.displayName ?? null;
        } else {
          const objcM = /^[+-]\[([^\s\]]+)\s+([^\]]+)\]$/.exec(sym);
          if (objcM) { className = objcM[1]; method = objcM[2]; }
        }
      }
      return {
        address: `0x${addr.toString(16)}`,
        where,
        className,
        method,
        image: img?.shortName ?? null,
        imagePath: img?.path ?? null,
        offset: img ? addr - img.base : null,
        vmaddr: img ? addr - (img.slide ?? 0) : null,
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
