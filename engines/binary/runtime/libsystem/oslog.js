// os_log at the symbol boundary (libsystem_trace): the compiler packs each call's arguments into a buffer { u8 summary, u8 count, items { u8 descriptor, u8 size,
// bytes } } and calls _os_log_impl(dso, log, type, format, buffer, size). The lab decodes it, formats the message with the format string (privacy annotations
// such as %{public}s removed) and hands it to the runner's log channel, the way a device sends it to the unified log (not to stdout).
import { formatC, slots, varargs } from './format.js';
import { n, s32, u32 } from './libc.js';

const TYPE_NAME = { 0: 'default', 1: 'info', 2: 'debug', 16: 'error', 17: 'fault' };

export function addOsLog(lib, data, ctx) {
  const logs = new Map();
  const newLog = (p, subsystem, category) => { const h = p.malloc(64); p.memory.fill(h, 0, 64); logs.set(h, { subsystem, category }); return ctx.osObject(p, h, 'OS_os_log'); };   // an Objective-C object of class OS_os_log (libsystem/os-objects.js)
  data._os_log_default = p => newLog(p, '', '');
  data._os_log_disabled = p => { const h = newLog(p, '', ''); logs.get(h).disabled = true; return h; };
  lib.os_log_create = (p, c) => newLog(p, p.readString(n(c, 0)), p.readString(n(c, 1)));
  lib.os_log_type_enabled = (p, c) => { const l = logs.get(n(c, 0)); if (l?.disabled) return 0; const t = u32(c, 1) & 0xff; return t === 1 || t === 2 ? 0 : 1; };   // info and debug are off by default on a device
  const impl = (p, c) => {
    const log = logs.get(n(c, 1)), type = u32(c, 2) & 0xff, fmt = n(c, 3), buf = n(c, 4), size = u32(c, 5), mem = p.memory, args = [];
    if (buf && size >= 2) { let at = buf + 2; const count = mem.byte(buf + 1); for (let i = 0; i < count && at + 2 <= buf + size; i++) { const desc = mem.byte(at), len = mem.byte(at + 1); args.push({ kind: desc >> 4, bytes: mem.bytes(at + 2, len).slice() }); at += 2 + len; } }
    const text = mem.cString(fmt), clean = new TextDecoder().decode(text.slice()).replace(/%\{[^}]*\}/g, '%');
    let k = 0; const next = () => args[k++] ?? { kind: 0, bytes: new Uint8Array(8) };
    const reader = { int() { const a = next(), b = new Uint8Array(8); b.set(a.bytes.subarray(0, 8)); return new DataView(b.buffer).getBigUint64(0, true); }, double() { const a = next(), b = new Uint8Array(8); b.set(a.bytes.subarray(0, 8)); return new DataView(b.buffer).getFloat64(0, true); } };
    let message;
    try { message = formatC(new TextEncoder().encode(clean), reader, { readString: (ptr, max) => { const all = mem.cString(ptr); return max !== undefined ? all.subarray(0, max) : all; } }); }
    catch (error) { message = `${clean} (arguments not formatted: ${error.message})`; }
    ctx.osLog?.({ type: TYPE_NAME[type] ?? type, subsystem: log?.subsystem ?? '?', category: log?.category ?? '?', message });
  };
  lib._os_log_impl = lib._os_log_error_impl = lib._os_log_fault_impl = lib._os_log_debug_impl = impl;
  // ---- ASL and syslog (the Swift runtime's swift_reportError and fatal errors use asl_log; libSystem's _simple_asl_log): the message goes to the log channel, as a
  // device's unified log receives it. Levels: ASL 0 emergency .. 7 debug (syslog priorities, the low 3 bits). %m is strerror(errno), as in syslog(3).
  const LEVEL = ['emergency', 'alert', 'critical', 'error', 'warning', 'notice', 'info', 'debug'];
  const fmtOpts = p => ({ readString: (ptr, max) => { const all = p.memory.cString(ptr); return max !== undefined ? all.subarray(0, max) : all; }, readWide: () => [], storeCount: () => {} });
  const strerror = p => { const e = p.memory.readU32(p.errnoAddress); const t = p.memory.cString(Number(p.call(p.dyld.hle.get('/usr/lib/libSystem.B.dylib').lookup('_strerror'), [e]))); return new TextDecoder().decode(t.slice()); };
  const say = (p, level, fmtPtr, args, source) => {
    let fmt = p.memory.cString(fmtPtr).slice();
    if (fmt.includes(37)) { const t = new TextDecoder('latin1').decode(fmt.slice()); if (t.includes('%m')) fmt = new TextEncoder().encode(t.replace(/%m/g, strerror(p).replace(/%/g, '%%'))); }
    let message; try { message = formatC(fmt, args, fmtOpts(p)); } catch (error) { message = `${new TextDecoder().decode(fmt.slice())} (arguments not formatted: ${error.message})`; }
    const text = new TextDecoder().decode(Uint8Array.from(message, ch => ch.charCodeAt(0)));
    (ctx.logRecords ??= []).push({ source, level, message: text });
    ctx.osLog?.({ type: LEVEL[level & 7] ?? level, subsystem: source, category: '', message: text });
  };
  lib.asl_open = (p, c) => { const h = p.malloc(16); p.memory.fill(h, 0, 16); return h; };
  lib.asl_open_from_file = lib.asl_open;
  lib.asl_close = lib.asl_release = lib.asl_free = () => {};
  lib.asl_new = (p, c) => { const h = p.malloc(16); p.memory.fill(h, 0, 16); return h; };
  lib.asl_set = () => 0;
  lib.asl_log = (p, c) => { say(p, s32(c, 2), n(c, 3), varargs(c), 'asl'); return 0; };
  lib.asl_vlog = (p, c) => { say(p, s32(c, 2), n(c, 3), slots(p.memory, c.x[4]), 'asl'); return 0; };
  lib.asl_log_message = (p, c) => { say(p, s32(c, 0), n(c, 1), varargs(c), 'asl'); return 0; };
  lib._simple_asl_log = (p, c) => { const t = n(c, 2) ? p.readString(n(c, 2)) : ''; (ctx.logRecords ??= []).push({ source: 'asl', level: s32(c, 0), message: t }); ctx.osLog?.({ type: LEVEL[s32(c, 0) & 7], subsystem: n(c, 1) ? p.readString(n(c, 1)) : 'asl', category: '', message: t }); };
  lib.syslog = (p, c) => { say(p, s32(c, 0), n(c, 1), varargs(c), 'syslog'); };
  lib.vsyslog = (p, c) => { say(p, s32(c, 0), n(c, 1), slots(p.memory, c.x[2]), 'syslog'); };
  lib.openlog = lib.closelog = () => {}; lib.setlogmask = (p, c) => 0xff;
  // CrashReporter's message (CRSetCrashLogMessage / the image's __crashreporter_info__): recorded, and named in the report when the process then dies
  lib.CRSetCrashLogMessage = lib.CRSetCrashLogMessage2 = (p, c) => { const m = n(c, 0) ? p.readString(n(c, 0)) : null; ctx.crashMessage = m; if (m) (ctx.logRecords ??= []).push({ source: 'crashreporter', level: 2, message: m }); };
  lib.os_signpost_enabled = () => 0;
  lib._os_signpost_emit_with_name_impl = () => {};
  lib.os_signpost_id_generate = () => 1;
  lib.os_signpost_id_make_with_pointer = (p, c) => c.x[1];
}
