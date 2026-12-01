// A compact reader of Swift mangled names ($s / _$s, Swift 5 mangling) for the diagnostics summary's first screen: Module.Type.member, with argument labels,
// accessors, closures and the common thunks, as `swift-demangle --simplified` prints them but with the module kept. It reads the entity's context and name
// (identifiers with word substitutions, A-substitutions, the standard types, extensions, private discriminators) and classifies the symbol by its final
// operators; it does not print types. A name it cannot read is answered null, and the caller keeps the mangled name: nothing is guessed.
// The mangling grammar is Swift's docs/ABI/Mangling.rst (Apache-2.0); expected outputs in tests/summary.test.mjs come from swift-demangle on synthetic symbols.

const STD = { A: 'AutoreleasingUnsafeMutablePointer', a: 'Array', b: 'Bool', D: 'Dictionary', d: 'Double', f: 'Float', h: 'Set', I: 'DefaultIndices', i: 'Int', J: 'Character',
  N: 'ClosedRange', n: 'Range', O: 'ObjectIdentifier', P: 'UnsafePointer', p: 'UnsafeMutablePointer', R: 'UnsafeBufferPointer', r: 'UnsafeMutableBufferPointer', S: 'String',
  s: 'Substring', u: 'UInt', V: 'UnsafeRawPointer', v: 'UnsafeMutableRawPointer', W: 'UnsafeRawBufferPointer', w: 'UnsafeMutableRawBufferPointer', q: 'Optional',
  B: 'BinaryFloatingPoint', E: 'Encodable', e: 'Decodable', F: 'FloatingPoint', G: 'RandomNumberGenerator', H: 'Hashable', j: 'Numeric', K: 'BidirectionalCollection',
  k: 'RandomAccessCollection', L: 'Comparable', l: 'Collection', M: 'MutableCollection', m: 'RangeReplaceableCollection', Q: 'Equatable', T: 'Sequence', t: 'IteratorProtocol',
  U: 'UnsignedInteger', X: 'RangeExpression', x: 'Strideable', Y: 'RawRepresentable', y: 'StringProtocol', Z: 'SignedInteger', z: 'BinaryInteger' };
const STD_C = { A: 'Actor', C: 'CheckedContinuation', c: 'UnsafeContinuation', E: 'CancellationError', e: 'UnownedSerialExecutor', F: 'Executor', f: 'SerialExecutor',
  G: 'TaskGroup', g: 'ThrowingTaskGroup', I: 'AsyncIteratorProtocol', i: 'AsyncSequence', J: 'UnownedJob', M: 'MainActor', P: 'TaskPriority', S: 'AsyncStream', s: 'AsyncThrowingStream', T: 'Task', t: 'UnsafeCurrentTask' };
// the final operators of a symbol (outermost last) and how the summary names them; an empty name is left out
const SUFFIXES = [
  [/TA$/, 'partial apply for'], [/Ta$/, 'partial apply for'], [/To$/, '@objc'], [/TO$/, '@nonobjc'], [/Tq$/, 'method descriptor for'], [/TW$/, 'protocol witness for'], [/Tj$/, 'dispatch thunk of'],
  [/TJ\w*$/, 'derivative of'], [/Tu$/, 'async function pointer to'], [/TQ\d*_$/, 'await resume of'], [/TY\d*_$/, 'suspend resume of'], [/TR$|Tr$/, 'thunk for'], [/Tm$/, 'merged'],
  [/Tf[\w]*?_$/, 'specialized'], [/Tt\w*?q5$/, 'specialized'], [/Tg\w*?5$/, 'specialized'], [/W[Oo][a-z]$/, 'outlined helper for'], [/Mn$/, 'nominal type descriptor for'], [/Ma$/, 'type metadata accessor for'],
  [/MN$|N$/, 'type metadata for'], [/Mf$/, 'full type metadata for'], [/Mm$/, 'metaclass for'], [/MF$/, 'field descriptor for'], [/MV$/, 'property descriptor for'], [/MXM$/, 'module descriptor'],
  [/WV$/, 'value witness table for'], [/WP$/, 'protocol witness table for'], [/Wvd$/, 'field offset for'], [/H[nrc]$/, 'runtime record for'], [/Mc$/, 'conformance descriptor for'],
  [/fA\d*_$/, 'default argument of'], [/_WZ$/, 'one-time initializer of'], [/_Wz$/, 'one-time token of'], [/W[lL]$/, 'lazy witness table for'], [/M[RdLl]$/, 'metadata cache for'],
  [/Mp$/, 'protocol descriptor for'], [/TL$/, 'requirements base of'], [/_pMF$/, 'field descriptor for'], [/w(?:CP|Cp|cP|ca|cp|et|st|ta|tk|Tk|xx|xs|xg|xh|ug|ui|up|pr|ps|ty)$/, 'value witness for'], [/\.resume\.\d+$/, ''],
];
const ACCESSOR = { g: 'getter', s: 'setter', M: 'modify', r: 'read', x: 'modify2', y: 'read2', W: 'didset', w: 'willset', au: 'unsafeMutableAddressor', lu: 'unsafeAddressor', p: '' };

/** The short form of a Swift symbol, or null when it is not one or cannot be read. */
export function shortSwiftName(symbol) {
  const raw = String(symbol ?? '');
  const m = /^_?\$[sSe]/.exec(raw); if (!m) return null;
  try { return read(raw.slice(m[0].length)); } catch { return null; }
}
/** A symbol as the first screen shows it: Swift names short, anything else as it is; cut to `max` characters with an ellipsis. */
export function shortSymbol(symbol, max = 90) {
  const s = String(symbol ?? ''), short = shortSwiftName(s) ?? s;
  return short.length > max ? `${short.slice(0, max - 1)}…` : short;
}
/** Every Swift symbol inside a text (a frame "image+0x10 (_$s...+0x8)", a stop message) replaced by its short form. */
export function shortSwiftNamesIn(text) {
  return String(text ?? '').replace(/_?\$[sS][A-Za-z0-9_$.]+?(?=\+0x|[\s),;'"]|$)/g, (sym) => shortSwiftName(sym) ?? sym);
}

const init0 = (entity, closure) => /f[Cc]Z?$/.test(entity) || (!!closure && /f[Cc]/.test(entity));
function read(text) {
  let pos = 0; const words = [], subs = [];
  const peek = (k = 0) => text[pos + k] ?? '', isDigit = (c) => c >= '0' && c <= '9', isLower = (c) => c >= 'a' && c <= 'z', isUpper = (c) => c >= 'A' && c <= 'Z';
  const natural = () => { let n = ''; while (isDigit(peek())) n += text[pos++]; return n === '' ? -1 : Number(n); };
  const addWords = (slice) => {   // Swift's word splitting (Demangler::demangleIdentifier): words of 2+ characters, at most 26
    let start = -1;
    for (let i = 0; i <= slice.length; i++) {
      const c = i < slice.length ? slice[i] : '';
      if (start >= 0 && (c === '_' || c === '' || (!isUpper(slice[i - 1]) && isUpper(c)))) { if (i - start >= 2 && words.length < 26) words.push(slice.slice(start, i)); start = -1; }
      if (start < 0 && c !== '' && !isDigit(c) && c !== '_') start = i;
    }
  };
  const identifier = () => {   // <n><chars>, or 0 followed by word substitutions and literal parts; 00 (punycode) is not read
    if (!isDigit(peek())) return null;
    let subst = false;
    if (peek() === '0') { if (peek(1) === '0') return null; pos++; subst = true; }
    let out = '';
    do {
      while (subst && /[A-Za-z]/.test(peek())) { const c = text[pos++], i = isLower(c) ? c.charCodeAt(0) - 97 : c.charCodeAt(0) - 65; if (isUpper(c)) subst = false; if (i >= words.length) throw new Error('word'); out += words[i]; }
      if (peek() === '0') { pos++; break; }
      const n = natural(); if (n <= 0) { if (out) break; throw new Error('identifier'); }
      const slice = text.slice(pos, pos + n); if (slice.length < n) throw new Error('short'); out += slice; addWords(slice); pos += n;
    } while (subst);
    subs.push(out); return out;
  };
  const substitution = () => {   // A<letters> (lowercase: one more follows, a count may precede) or A<n>_
    pos++; const got = []; let repeat = -1;
    for (;;) {
      const c = peek();
      if (isLower(c) || isUpper(c)) { pos++; const v = subs[c.charCodeAt(0) - (isLower(c) ? 97 : 65)]; if (v === undefined) throw new Error('subst'); for (let k = 0; k < Math.max(1, repeat); k++) got.push(v); repeat = -1; if (isUpper(c)) return got; continue; }
      if (c === '_') { pos++; const v = subs[repeat + 27]; if (v === undefined) throw new Error('subst'); got.push(v); return got; }
      repeat = natural(); if (repeat < 0) throw new Error('subst');
    }
  };
  // the context and the entity's name: a stack of names; a nominal kind joins the two on top
  const stack = [];
  for (;;) {
    const c = peek();
    if (isDigit(c)) {
      const before = pos, id = identifier();
      if (/^_/.test(id) && peek() === 'L' && peek(1) === 'L' && stack.length) { pos += 2; continue; }   // a private discriminator after the name
      const ext = /^[A-Za-z_]{0,40}?lE/.exec(text.slice(pos));   // an extension with a generic signature in this module: ...<module><requirements>lE
      if (stack.length && ext && !/\d/.test(ext[0])) { pos += ext[0].length; continue; }
      if (peek() === 'E' && stack.length) { pos++; continue; }   // an extension declared in this module: the context stays
      if (pos === before) break;
      stack.push(id); continue;
    }
    if (c === '_' && stack.length >= 2 && (isDigit(peek(1)) || peek(1) === '_' || /[ySAx]/.test(peek(1)))) { pos++; stack.push('_'); continue; }   // an unlabeled argument among the labels
    if ('CVOP'.includes(c) && stack.length >= 2) {
      if (stack.at(-1) === '_') break;
      if (stack.length > 2) { stack.splice(-2); break; }   // a type after the name (a property's type, a conformance's protocol): not part of the name
      pos++; const name = stack.pop(), ctx = stack.pop(), t = `${ctx}.${name}`; stack.push(t); subs.push(t); continue;
    }
    if (c === 'A') {   // a substitution: the context at the start, else only a context that a nominal kind or an extension follows (a type after the name is not read)
      const at = pos, got = substitution();
      if (stack.length && !'CVOPE'.includes(peek())) { pos = at; break; }
      stack.push(...got); if (peek() === 'E' && stack.length >= 2) { pos++; stack.pop(); } continue;
    }
    if (stack.length === 0 && c === 's') { pos++; stack.push('Swift'); continue; }
    if (stack.length === 0 && c === 'S') {
      const k = peek(1);
      if (k === 'o' || k === 'C') { pos += 2; stack.push('__C'); continue; }
      if (k === 'c' && STD_C[peek(2)]) { pos += 3; stack.push(`Swift.${STD_C[text[pos - 1]]}`); continue; }
      if (STD[k]) { pos += 2; stack.push(`Swift.${STD[k]}`); if (peek() === 's' && peek(1) === 'E') pos += 2; continue; }
      return null;
    }
    if (c === 's' && peek(1) === 'E' && stack.length) { pos += 2; continue; }   // an extension declared in the Swift module
    break;
  }
  if (!stack.length) return null;
  const tail = text.slice(pos);
  // the outer operators, outermost last: thunks, descriptors, metadata
  let rest = tail, prefix = [];
  for (let again = true; again;) {
    again = false;
    for (const [re, name] of SUFFIXES) { const m = re.exec(rest); if (m && (m.index > 0 || rest === m[0])) { rest = rest.slice(0, m.index); if (name && !prefix.includes(name)) prefix.unshift(name); again = rest.length > 0; break; } }
  }
  // closures: the last one is the innermost
  const closures = [...rest.matchAll(/f([Uu])(\d*)_/g)];
  const closure = closures.length ? closures.at(-1) : null;
  const entity = closure ? rest.slice(0, closures[0].index) : rest;
  // the entity's kind, from its own operators
  let ctxParts = stack.slice(), name = null, labels = [];
  const firstType = ctxParts.findIndex((s) => s.includes('.'));
  // the context is the last joined name (Module.Type) or the module; the next is the name; the rest are argument labels
  const ctxAt = ctxParts.reduce((a, s, i) => (s.includes('.') ? i : a), firstType >= 0 ? firstType : 0);
  const ctx = ctxParts[ctxAt]; name = ctxParts[ctxAt + 1] ?? null; labels = ctxParts.slice(ctxAt + 2);
  if (!init0(entity, closure) && labels.length && !/F(Z?)$/.test(entity)) { name = null; labels = []; }   // identifiers after the name of something that is not a function are a type, not labels
  if (prefix.includes('protocol witness for')) { name = null; labels = []; }   // <conforming type><protocol><requirement>: the requirement is read below
  const init = /f[Cc]Z?$/.test(entity) || (closure && /f[Cc]/.test(entity)), deinit = /f[Dd]$/.test(entity);
  if (init && name) { labels = [name, ...labels]; name = null; }
  const acc = /v(au|lu|[gsMrxyWwp])(Z?)/.exec(entity);
  const isStatic = /(?:v(?:au|lu|[gsMrxyWwp])|F|f[Cc])Z/.test(entity) && !init;
  const fn = /F(Z?)$/.test(entity) || /F(Z?)(?:[A-Z][a-z]?)?$/.test(entity) || init;
  let out = ctx.replace(/^__C\./, '');
  if (init) out += '.init'; else if (deinit) out += /fD$/.test(entity) ? '.__deallocating_deinit' : '.deinit'; else if (name) out += `.${name}`;
  if (labels.length && (fn || init)) out += `(${labels.map((l) => `${l}:`).join('')})`;   // without labels the arity is not read: no parentheses
  if (acc && name && !fn) { const a = ACCESSOR[acc[1]]; if (a) out += `.${a}`; }
  if (isStatic) out = `static ${out}`;
  for (const c of closures) out = `${c[1] === 'u' ? 'implicit closure' : 'closure'} #${c[2] === '' ? 1 : Number(c[2]) + 2} in ${out}`;   // outermost first: the innermost is said first
  if (prefix.includes('protocol witness for')) {   // <type><protocol>...P<requirement>: the requirement's name, read at the P that ends the protocol
    const at = /P(?=\d)/.exec(tail); if (at) { pos += at.index + 1; const req = identifier(); if (req) out += `.${req}`; }
  }
  if (prefix.length) out = `${prefix.join(' ')} ${out}`;
  return out;
}
