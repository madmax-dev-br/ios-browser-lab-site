// The lab's libSystem.B.dylib (and the /usr/lib/system/* libraries it re-exports): an HLE image whose exports are lab functions (reached through real-code stubs)
// and data objects. createLibSystem returns { name, lookup(symbol) }: the address for a Mach-O symbol name (leading underscore), or null when the lab lacks it,
// so the loader records it as unresolved (it then traps by name when called).
import { APKError } from '../engine/apk-error.js';
import { addLibc, n, s32, u32 } from './libc.js';
import { addStdio } from './stdio.js';
import { addPthread } from './pthread.js';
import { addMach } from './mach.js';
import { addMath } from './math.js';
import { addBlocks } from './blocks.js';
import { addDyldApi } from '../macho/dyld-api.js';
import { addOsLog } from './oslog.js';
import { addLocale } from './locale.js';
import { addDispatch } from './dispatch.js';
import { addMachPorts } from './mach-ports.js';
import { addExtra } from './extra.js';
import { DEFAULT_DEVICE } from './device.js';
import { addOsObjects } from './os-objects.js';
import { addContainer } from './container.js';
import { addPipes } from './pipes.js';
import { addPosixMore } from './posix-more.js';
import { addMallocZones } from './malloc-zones.js';
import { addWorkgroups } from './workgroups.js';
import { addTimeFormat } from './time-format.js';
import { addWide } from './wide.js';
import { addFsTree } from './fs-tree.js';
import { addSystemMisc } from './system-misc.js';

export const LIBSYSTEM = '/usr/lib/libSystem.B.dylib';

export function createLibSystem(process, ctx) {
  const lib = Object.create(null), data = Object.create(null);
  ctx.wakeThreads = () => process.threads?.wake();
  ctx.device = Object.freeze({ ...DEFAULT_DEVICE, ...(ctx.device ?? {}) });   // libsystem/device.js: the one device identity
  addOsObjects(lib, data, ctx); addPosixMore(lib, data, ctx); addLibc(lib, data, ctx); addStdio(lib, data, ctx); addPthread(lib, data, ctx); addMach(lib, data, ctx); addMath(lib, data, ctx); addBlocks(lib, data, ctx); addDyldApi(lib, data, ctx); addOsLog(lib, data, ctx); addLocale(lib, data, ctx); addMachPorts(lib, data, ctx); addDispatch(lib, data, ctx); addExtra(lib, data, ctx); addTimeFormat(lib, data, ctx); addWide(lib, data, ctx); addFsTree(lib, data, ctx); addMallocZones(lib, data, ctx); addWorkgroups(lib, data, ctx); addContainer(lib, data, ctx); addPipes(lib, data, ctx); addSystemMisc(lib, data, ctx);
  // signals: dispositions are recorded; the lab never raises a signal into the process (no SIGPIPE, no timers), so a handler never runs
  const actions = new Map();
  lib.signal = (p, c) => { const old = actions.get(s32(c, 0)) ?? 0; actions.set(s32(c, 0), n(c, 1)); return old; };
  lib.sigaction = (p, c) => { const sig = s32(c, 0), act = n(c, 1), old = n(c, 2); if (old) { p.memory.fill(old, 0, 16); p.memory.writePtr(old, actions.get(sig) ?? 0); } if (act) actions.set(sig, p.memory.readPtr(act)); return 0; };
  lib.sigemptyset = (p, c) => { p.memory.writeU32(n(c, 0), 0); return 0; };
  lib.sigfillset = (p, c) => { p.memory.writeU32(n(c, 0), 0xffffffff); return 0; };
  lib.sigaddset = (p, c) => { p.memory.writeU32(n(c, 0), p.memory.readU32(n(c, 0)) | (1 << (s32(c, 1) - 1))); return 0; };
  lib.sigdelset = (p, c) => { p.memory.writeU32(n(c, 0), p.memory.readU32(n(c, 0)) & ~(1 << (s32(c, 1) - 1))); return 0; };
  lib.sigprocmask = lib.pthread_sigmask = (p, c) => { if (n(c, 2)) p.memory.writeU32(n(c, 2), 0); return 0; };
  lib.sigaltstack = (p, c) => { if (n(c, 1)) p.memory.fill(n(c, 1), 0, 24); return 0; };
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
