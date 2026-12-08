// The lab's libSystem.B.dylib (and the /usr/lib/system/* libraries it re-exports): an HLE image whose exports are lab functions (reached through real-code stubs)
// and data objects. createLibSystem returns { name, lookup(symbol) }: the address for a Mach-O symbol name (leading underscore), or null when the lab lacks it,
// so the loader records it as unresolved (it then traps by name when called).
import { addSignals } from './signals.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addMemStreams } from './memstreams.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { APKError } from '../engine/apk-error.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addLibc, n, s32, u32 } from './libc.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addStdio } from './stdio.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addPthread } from './pthread.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addMach } from './mach.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addMath } from './math.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addSimd, addHalfMath } from './simd.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addBlocks } from './blocks.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addDyldApi } from '../macho/dyld-api.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addOsLog } from './oslog.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addLocale } from './locale.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addDispatch } from './dispatch.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addMachPorts } from './mach-ports.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addMachHost } from './mach-host.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addNotify } from './notify.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addExtra } from './extra.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { DEFAULT_DEVICE } from './device.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addOsObjects } from './os-objects.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addContainer } from './container.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addPipes } from './pipes.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addPosixMore } from './posix-more.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addMallocZones } from './malloc-zones.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addWorkgroups } from './workgroups.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addTimeFormat } from './time-format.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addWide } from './wide.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addFsTree } from './fs-tree.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addSystemMisc } from './system-misc.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addSockets } from './sockets.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addRandomFamily } from './random-family.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addPosixGaps } from './posix-gaps.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addApiAccounts } from '../macho/api-accounts.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addHostCrypto } from './host-crypto.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addHostBignum } from './host-bignum.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addCgRaster } from './cg-raster.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addLibMacho } from './libmacho.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addAsl } from './asl.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';
import { addStrHash } from './strhash.js?b=a38e82a3537d4148536a97cac507b1aab185e7de';

export const LIBSYSTEM = '/usr/lib/libSystem.B.dylib';

export function createLibSystem(process, ctx) {
  const lib = Object.create(null), data = Object.create(null);
  ctx.wakeThreads = () => process.threads?.wake();
  ctx.device = Object.freeze({ ...DEFAULT_DEVICE, ...(ctx.device ?? {}) });   // libsystem/device.js: the one device identity
  process.cpu.cntfrq = ctx.device.timebaseHz;   // CNTFRQ_EL0 / CNTVCT_EL0 (engine/cpu.js), the same counter as mach_absolute_time
  addOsObjects(lib, data, ctx); addPosixMore(lib, data, ctx); addLibc(lib, data, ctx); addStdio(lib, data, ctx); addPthread(lib, data, ctx); addMach(lib, data, ctx); addMath(lib, data, ctx); addSimd(lib, data); addHalfMath(lib); addBlocks(lib, data, ctx); addDyldApi(lib, data, ctx); addOsLog(lib, data, ctx); addLocale(lib, data, ctx); addMachPorts(lib, data, ctx); addMachHost(lib, data, ctx); addNotify(lib, data, ctx); addDispatch(lib, data, ctx); addExtra(lib, data, ctx); addTimeFormat(lib, data, ctx); addWide(lib, data, ctx); addFsTree(lib, data, ctx); addMallocZones(lib, data, ctx); addWorkgroups(lib, data, ctx); addContainer(lib, data, ctx); addPipes(lib, data, ctx); addSockets(lib, data, ctx); addRandomFamily(lib, data, ctx); addSystemMisc(lib, data, ctx); addPosixGaps(lib, data, ctx);
  addLibMacho(lib, data, ctx);   // NXArchInfo table and the getsect header walks (libsystem/libmacho.js)
  addAsl(lib, data, ctx);   // the asl_* family: messages, queries, lists, searches, clients (libsystem/asl.js)
  addStrHash(lib, data, ctx);   // hash_create / hash_search ... (libc's strhash) and atexit_b (libsystem/strhash.js)
  // signals: libsystem/signals.js (dispositions, masks, delivery of the signals the process sends itself, SIGPIPE)
  addSignals(lib, data, ctx, process);
  addMemStreams(lib, data, ctx);   // open_memstream, open_wmemstream, fmemopen, funopen (libsystem/memstreams.js)
  lib.sigemptyset = (p, c) => { p.memory.writeU32(n(c, 0), 0); return 0; };
  lib.sigfillset = (p, c) => { p.memory.writeU32(n(c, 0), 0xffffffff); return 0; };
  lib.sigaddset = (p, c) => { p.memory.writeU32(n(c, 0), p.memory.readU32(n(c, 0)) | (1 << (s32(c, 1) - 1))); return 0; };
  lib.sigdelset = (p, c) => { p.memory.writeU32(n(c, 0), p.memory.readU32(n(c, 0)) & ~(1 << (s32(c, 1) - 1))); return 0; };
  // void lab_foundation_tolerated(const char *) and the generic lab_tolerated(const char *): a lab library (Foundation, UIKit, ...) names an answer of its
  // own that is not Apple's. The text goes once into the run's tolerated list (the report's "tolerant stubs that ran", the page's diagnostics summary).
  // In libSystem, so that the weak import is bound wherever the engine runs, not only where a front's Node host is installed.
  lib.lab_tolerated = lib.lab_foundation_tolerated = (p, c) => { const at = n(c, 0); if (!at) return; const t = p.readString(at); if (!p.tolerated.includes(t)) p.tolerated.push(t); };
  addApiAccounts(lib);   // lab_api_enter / lab_api_leave / lab_api_count: the lab's libraries report their expensive calls (macho/api-accounts.js)
  addHostCrypto(lib);   // lab_cc_hmac_rounds: PBKDF2's iterations computed by the host for libcommonCrypto (libsystem/host-crypto.js; launch option hostCrypto: false keeps the guest's loop)
  addHostBignum(lib);   // lab_mp_exptmod, lab_mp_strong_lucas, lab_ecc_mulmod, lab_ecc_mul2add: Security's RSA and EC big numbers computed by the host (libsystem/host-bignum.js; the same option)
  addCgRaster(lib);   // lab_cg_raster_fill / lab_cg_raster_mask: CoreGraphics' rasterizer as native WebAssembly (libsystem/cg-raster.js; launch option cgRasterWasm, off by default)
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
