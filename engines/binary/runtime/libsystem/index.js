// The lab's libSystem.B.dylib (and the /usr/lib/system/* libraries it re-exports): an HLE image whose exports are lab functions (reached through real-code stubs)
// and data objects. createLibSystem returns { name, lookup(symbol) }: the address for a Mach-O symbol name (leading underscore), or null when the lab lacks it,
// so the loader records it as unresolved (it then traps by name when called).
import { APKError } from '../engine/apk-error.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addLibc, n, s32, u32 } from './libc.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addStdio } from './stdio.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addPthread } from './pthread.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addMach } from './mach.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addMath } from './math.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addSimd, addHalfMath } from './simd.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addBlocks } from './blocks.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addDyldApi } from '../macho/dyld-api.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addOsLog } from './oslog.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addLocale } from './locale.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addDispatch } from './dispatch.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addMachPorts } from './mach-ports.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addMachHost } from './mach-host.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addNotify } from './notify.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addExtra } from './extra.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { DEFAULT_DEVICE } from './device.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addOsObjects } from './os-objects.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addContainer } from './container.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addPipes } from './pipes.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addPosixMore } from './posix-more.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addMallocZones } from './malloc-zones.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addWorkgroups } from './workgroups.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addTimeFormat } from './time-format.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addWide } from './wide.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addFsTree } from './fs-tree.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addSystemMisc } from './system-misc.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addSockets } from './sockets.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addRandomFamily } from './random-family.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';
import { addPosixGaps } from './posix-gaps.js?b=8cc75692a020143d1e3c1eaa4ccae4d0b202c6b8';

export const LIBSYSTEM = '/usr/lib/libSystem.B.dylib';

export function createLibSystem(process, ctx) {
  const lib = Object.create(null), data = Object.create(null);
  ctx.wakeThreads = () => process.threads?.wake();
  ctx.device = Object.freeze({ ...DEFAULT_DEVICE, ...(ctx.device ?? {}) });   // libsystem/device.js: the one device identity
  process.cpu.cntfrq = ctx.device.timebaseHz;   // CNTFRQ_EL0 / CNTVCT_EL0 (engine/cpu.js), the same counter as mach_absolute_time
  addOsObjects(lib, data, ctx); addPosixMore(lib, data, ctx); addLibc(lib, data, ctx); addStdio(lib, data, ctx); addPthread(lib, data, ctx); addMach(lib, data, ctx); addMath(lib, data, ctx); addSimd(lib); addHalfMath(lib); addBlocks(lib, data, ctx); addDyldApi(lib, data, ctx); addOsLog(lib, data, ctx); addLocale(lib, data, ctx); addMachPorts(lib, data, ctx); addMachHost(lib, data, ctx); addNotify(lib, data, ctx); addDispatch(lib, data, ctx); addExtra(lib, data, ctx); addTimeFormat(lib, data, ctx); addWide(lib, data, ctx); addFsTree(lib, data, ctx); addMallocZones(lib, data, ctx); addWorkgroups(lib, data, ctx); addContainer(lib, data, ctx); addPipes(lib, data, ctx); addSockets(lib, data, ctx); addRandomFamily(lib, data, ctx); addSystemMisc(lib, data, ctx); addPosixGaps(lib, data, ctx);
  // signals: dispositions are recorded. The one signal the lab raises is SIGPIPE (a write on a broken pipe or connection): ignored, or blocked, the write
  // fails with EPIPE; with the default action the process ends by SIGPIPE, as on a device; a handler would have to run, which the lab does not do: the run
  // stops by name
  const actions = new Map();
  ctx.sigpipe = (p, what) => {
    const a = actions.get(13) ?? 0, t = p.threads?.current; if (a === 1) return; if ((t?.sigmask ?? 0) & (1 << 12)) { if (t) t.sigpending = (t.sigpending ?? 0) | (1 << 12); return; }   // SIG_IGN, or blocked (pending, never delivered here: sigpending reports it)
    if (a === 0) throw new APKError(`SIGPIPE: ${what} from ${p.describe(Number(p.activeCpu?.x?.[30] ?? 0n) - 4)}; the process ends with that signal (its default action), as on a device`, { kind: 'process-signal', signal: 13 });
    throw new APKError(`SIGPIPE: ${what}, and a SIGPIPE handler is installed: the lab does not run signal handlers`, { kind: 'libsystem-signal', signal: 13 });
  };
  lib.signal = (p, c) => { const old = actions.get(s32(c, 0)) ?? 0; actions.set(s32(c, 0), n(c, 1)); return old; };
  lib.sigaction = (p, c) => { const sig = s32(c, 0), act = n(c, 1), old = n(c, 2); if (old) { p.memory.fill(old, 0, 16); p.memory.writePtr(old, actions.get(sig) ?? 0); } if (act) actions.set(sig, p.memory.readPtr(act)); return 0; };
  lib.sigemptyset = (p, c) => { p.memory.writeU32(n(c, 0), 0); return 0; };
  lib.sigfillset = (p, c) => { p.memory.writeU32(n(c, 0), 0xffffffff); return 0; };
  lib.sigaddset = (p, c) => { p.memory.writeU32(n(c, 0), p.memory.readU32(n(c, 0)) | (1 << (s32(c, 1) - 1))); return 0; };
  lib.sigdelset = (p, c) => { p.memory.writeU32(n(c, 0), p.memory.readU32(n(c, 0)) & ~(1 << (s32(c, 1) - 1))); return 0; };
  lib.sigprocmask = lib.pthread_sigmask = (p, c) => {   // the calling thread's mask (SIGPIPE reads it): SIG_BLOCK 1, SIG_UNBLOCK 2, SIG_SETMASK 3
    const t = p.threads?.current ?? {}, old = t.sigmask ?? 0, how = s32(c, 0), set = n(c, 1) ? p.memory.readU32(n(c, 1)) : null;
    if (n(c, 2)) p.memory.writeU32(n(c, 2), old);
    if (set !== null) t.sigmask = how === 1 ? (old | set) >>> 0 : how === 2 ? (old & ~set) >>> 0 : how === 3 ? set : old;
    return 0; };
  lib.sigaltstack = (p, c) => { if (n(c, 1)) p.memory.fill(n(c, 1), 0, 24); return 0; };
  // void lab_foundation_tolerated(const char *) and the generic lab_tolerated(const char *): a lab library (Foundation, UIKit, ...) names an answer of its
  // own that is not Apple's. The text goes once into the run's tolerated list (the report's "tolerant stubs that ran", the page's diagnostics summary).
  // In libSystem, so that the weak import is bound wherever the engine runs, not only where a front's Node host is installed.
  lib.lab_tolerated = lib.lab_foundation_tolerated = (p, c) => { const at = n(c, 0); if (!at) return; const t = p.readString(at); if (!p.tolerated.includes(t)) p.tolerated.push(t); };
  lib.raise = (p, c) => { throw new APKError(`raise(${s32(c, 0)}) from ${p.describe(Number(c.x[30]) - 4)}: the process ends with that signal`, { kind: 'process-signal', signal: s32(c, 0) }); };
  const cache = new Map();
  return {
    name: LIBSYSTEM, lib, data, subImages: true,
    lookup(symbol) {
      if (cache.has(symbol)) return cache.get(symbol);
      const name = symbol.startsWith('_') ? symbol.slice(1) : symbol;
      let v = null;
      if (data[name]) v = data[name](process);
      else if (typeof lib[name] === 'function') v = process.hostEntry(name, lib[name]);
      cache.set(symbol, v); return v;
    },
  };
}
