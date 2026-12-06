// Pure-Wasm fast path for the hottest libSystem host calls (PERFORMANCE-STUDY.md §4.6).
// Compiled once per Arm64Tier and installed as the translated regions' `m.h(S, index) -> i32` import.
// Handles __chkstk_darwin, memcpy/memmove, __memcpy_chk/__memmove_chk, memset/__memset_chk, bzero/__bzero,
// memcmp/bcmp, strlen, pthread_getspecific, and uncontended os_unfair_lock_{lock,trylock,unlock} directly
// over guest memory (m.g) and state memory (m.s) with zero Wasm->JS crossing. Any out-of-bounds access,
// code/watched page write, overflow, recursive lock, or lock contention falls back to the JS fastHost `m.j`.
import { ATOMIC, Code, OP, T, uleb } from './wasm-emit.js?b=635d95411e0452ba36de26ff4a56e55df2ca8906';

export const WASM_HOST_KIND = {
  __chkstk_darwin: 1,
  memcpy: 2, memmove: 2,
  __memcpy_chk: 3, __memmove_chk: 3,
  memset: 4, __memset_chk: 4,
  bzero: 5, __bzero: 5,
  memcmp: 6, bcmp: 6,
  strlen: 7,
  pthread_getspecific: 8, _pthread_getspecific_direct: 8,
  os_unfair_lock_lock: 9, os_unfair_lock_lock_with_options: 9, os_unfair_lock_lock_with_flags: 9,
  os_unfair_lock_trylock: 10,
  os_unfair_lock_unlock: 11,
  malloc_size: 12, malloc_usable_size: 12,
  pthread_self: 13,
  pthread_setspecific: 14,
  strcmp: 15,
  strncmp: 16,
  tlv_get_addr: 17,
  malloc_good_size: 18,
  malloc_default_zone: 19,
  malloc: 20, malloc_type_malloc: 20,
  calloc: 21, malloc_type_calloc: 21,
  free: 22, malloc_type_free: 22,
  malloc_zone_malloc: 23, 'malloc_zone.malloc': 23,
  malloc_zone_calloc: 24, 'malloc_zone.calloc': 24,
  malloc_zone_free: 25, 'malloc_zone.free': 25, 'malloc_zone.free_definite_size': 25,
  pthread_mutex_lock: 26,
  pthread_mutex_trylock: 27,
  pthread_mutex_unlock: 28,
  memchr: 29,
  strcpy: 30,
  os_signpost_enabled: 31,
  os_log_type_enabled: 32,
  pthread_main_np: 33,
  os_unfair_recursive_lock_lock_with_options: 34,
  os_unfair_recursive_lock_unlock: 35,
  os_unfair_recursive_lock_tryunlock4objc: 36,
  realloc: 37, reallocf: 37, malloc_type_realloc: 37,
  malloc_zone_malloc_with_options: 38,
};

// Shared heap state layout in state memory (at `heapStateAt`, 2120 bytes):
//   +0   i64 arena         (current bump pointer in active 1 MiB arena, absolute guest address, or 0)
//   +8   i64 arenaEnd      (end of active 1 MiB arena, absolute guest address)
//   +16  i64 live          (live allocated bytes)
//   +24  i64 peak          (peak live bytes)
//   +32  i64 blocks        (live block count)
//   +40  i64 defaultZone   (mallocDefaultZone address)
//   +48  i64 heapZone      (mallocHeapZone address)
//   +56  i32 heapHistoryOn (non-zero forces JS fallback for heap history recording)
//   +60  i32 mutexWaiters  (count of threads waiting on any pthread_mutex)
//   +64  i32 heapLock      (atomic spinlock word for concurrent Wasm/JS heap operations when shared=true)
//   +72  256 * i64         (intrusive freelist heads for 16..4096 B classes; cls = (size >> 4) - 1)
export const WASM_HEAP_CLASSES = 256;
export const WASM_HEAP_MAX = WASM_HEAP_CLASSES * 16;   // 4096 bytes
export const WASM_HEAP_BYTES = 72 + WASM_HEAP_CLASSES * 8;   // 2120 bytes
export const HS = { ARENA: 0, ARENA_END: 8, LIVE: 16, PEAK: 24, BLOCKS: 32, DEFAULT_ZONE: 40, HEAP_ZONE: 48, HISTORY: 56, MUTEX_WAITERS: 60, HEAP_LOCK: 64, FREELISTS: 72 };

const SX = 0, STPIDRRO = 832;
const ENC = new TextEncoder();
const sec = (out, id, body) => { out.push(id); uleb(out, body.length); for (let i = 0; i < body.length; i++) out.push(body[i]); };
const str = (out, s) => { const b = ENC.encode(s); uleb(out, b.length); for (let i = 0; i < b.length; i++) out.push(b[i]); };

/**
 * Builds the single Wasm dispatcher function `h(S: i32, index: i32) -> i32` for `tier`.
 * Returns `null` if bulk-memory/memory64 compilation fails (caller falls back to JS fastHost).
 */
export function buildWasmHost({ guestMemory, stateMemory, sizeGlobal, jsFallback, baseN, bitmapLimit, hostKindAt, lockWaitersAt, defaultZoneAt, heapStateAt, mainThreadPort = 0, shared = false, maxGuestPages = 0, maxStatePages = 0 }) {
  // params: 0 = S (i32), 1 = index (i32)
  // locals (i64): 2=A0, 3=A1, 4=A2, 5=SZ, 6=T0, 7=T1, 8=T2, 9=T3
  // locals (i32): 10=KIND, 11=P0, 12=P1, 13=ME, 14=CLS
  const P_S = 0, P_IDX = 1;
  const A0 = 2, A1 = 3, A2 = 4, SZ = 5, T0 = 6, T1 = 7, T2 = 8, T3 = 9;
  const KIND = 10, P0 = 11, P1 = 12, ME = 13, CLS = 14;
  const base = BigInt(baseN);

  const c = new Code();
  const emitFallback = () => { c.get(P_S).get(P_IDX).op(OP.call, 0).op(OP.return); };
  const tryLockHeap = (fb) => {
    if (!shared || !heapStateAt) return;
    c.i32(heapStateAt + HS.HEAP_LOCK).i32(0).i32(1).atomic(ATOMIC.i32_rmw_cmpxchg, 1, 0, 2).op(OP.br_if, c.level - 1 - fb);
  };
  const unlockHeap = () => {
    if (!shared || !heapStateAt) return;
    c.i32(heapStateAt + HS.HEAP_LOCK).i32(0).atomic(ATOMIC.i32_store, 1, 0, 2);
  };
  const checkAlign4 = (offLocal, fb) => {
    if (!shared) return;
    c.get(offLocal).i64(3).op(OP.i64_and, OP.i64_eqz, OP.i32_eqz).op(OP.br_if, c.level - 1 - fb);
  };
  // Check guest range [off, off + len) with len > 0 is inside [4096, SZ]; jumps to `fb` block if invalid.
  const checkRange = (offLocal, lenLocal, fb) => {
    c.get(offLocal).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
    c.get(lenLocal).get(SZ).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
    c.get(offLocal).get(SZ).get(lenLocal).op(OP.i64_sub).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
  };
  // Check write bitmap m.s[p] === 0 for all 4 KiB pages overlapping [off, off + len) (len > 0); jumps to `fb` if dirty/OOB.
  const checkWritablePages = (offLocal, lenLocal, fb) => {
    c.get(offLocal).i64(12).op(OP.i64_shr_u, OP.i32_wrap_i64).set(P0);
    c.get(offLocal).get(lenLocal).op(OP.i64_add).i64(1).op(OP.i64_sub).i64(12).op(OP.i64_shr_u, OP.i32_wrap_i64).tee(P1);
    c.i32(bitmapLimit).op(OP.i32_ge_u).op(OP.br_if, c.level - 1 - fb);
    // Fast single-page check (99% of writes): if P0 == P1, just check one byte; else scan loop.
    c.get(P0).get(P1).op(OP.i32_eq).open(OP.if);
    c.get(P0).mem(OP.i32_load8_u, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.else();
    const lp = c.open(OP.loop);
    c.get(P0).mem(OP.i32_load8_u, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.get(P0).i32(1).op(OP.i32_add).tee(P0).get(P1).op(OP.i32_le_u).op(OP.br_if, c.level - 1 - lp);
    c.end();
    c.end();
  };
  // Load current thread's mach_thread_self port from [tpidrro + 0x18] into ME; jumps to `fb` if invalid/zero.
  const loadMePort = (fb) => {
    c.get(P_S).mem(OP.i64_load, 1, STPIDRRO).i64(base).op(OP.i64_sub).i64(0x18).op(OP.i64_add).set(T0);
    c.get(T0).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
    c.get(T0).i64(8).op(OP.i64_add).get(SZ).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
    c.get(T0).mem(OP.i64_load, 0, 0).op(OP.i32_wrap_i64).tee(ME).op(OP.i32_eqz).op(OP.br_if, c.level - 1 - fb);
  };

  // Outermost fallback block: breaking to `fb` invokes JS fastHost(S, index).
  const fb = c.open(OP.block);
  // Bounds-check index < 65536 and load kind byte from hostKindAt.
  c.get(P_IDX).i32(65536).op(OP.i32_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(P_IDX).mem(OP.i32_load8_u, 1, hostKindAt).tee(KIND).op(OP.i32_eqz).op(OP.br_if, c.level - 1 - fb);

  // Kind 1: __chkstk_darwin (no-op)
  c.get(KIND).i32(1).op(OP.i32_eq).open(OP.if);
  c.i32(0).op(OP.return);
  c.end();

  // Load current guest memory size into SZ once for all memory-touching kinds.
  c.global(0).set(SZ);

  // Kind 2 & 3: memcpy / memmove / __memcpy_chk / __memmove_chk
  c.get(KIND).i32(3).op(OP.i32_le_u).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX + 16).tee(A2).op(OP.i64_eqz).open(OP.if);
  // Even for len==0, __memcpy_chk (kind 3) must check len <= room (0 <= room is always true for unsigned!).
  c.i32(0).op(OP.return);
  c.end();
  c.get(KIND).i32(3).op(OP.i32_eq).open(OP.if);
  c.get(A2).get(P_S).mem(OP.i64_load, 1, SX + 24).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
  c.end();
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(base).op(OP.i64_sub).set(A0);
  c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(base).op(OP.i64_sub).set(A1);
  checkRange(A0, A2, fb);
  checkRange(A1, A2, fb);
  checkWritablePages(A0, A2, fb);
  // memory.copy 0, 0 (overlapping-safe in WebAssembly spec)
  c.get(A0).get(A1).get(A2).op(0xfc, 0x0a, 0x00, 0x00);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 4 & 5: memset / __memset_chk / bzero / __bzero
  c.get(KIND).i32(5).op(OP.i32_le_u).open(OP.if);
  c.get(KIND).i32(4).op(OP.i32_eq).open(OP.if);
  // memset(dst=X0, val=X1, len=X2)
  c.get(P_S).mem(OP.i64_load, 1, SX + 16).tee(A2).op(OP.i64_eqz).open(OP.if);
  c.i32(0).op(OP.return);
  c.end();
  c.get(P_S).mem(OP.i64_load, 1, SX + 8).op(OP.i32_wrap_i64).i32(0xff).op(OP.i32_and).set(ME);
  c.else();
  // bzero(dst=X0, len=X1)
  c.get(P_S).mem(OP.i64_load, 1, SX + 8).tee(A2).op(OP.i64_eqz).open(OP.if);
  c.i32(0).op(OP.return);
  c.end();
  c.i32(0).set(ME);
  c.end();
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(base).op(OP.i64_sub).set(A0);
  checkRange(A0, A2, fb);
  checkWritablePages(A0, A2, fb);
  // memory.fill 0
  c.get(A0).get(ME).get(A2).op(0xfc, 0x0b, 0x00);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 6: memcmp / bcmp (a=X0, b=X1, len=X2)
  c.get(KIND).i32(6).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX + 16).tee(A2).op(OP.i64_eqz).open(OP.if);
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(base).op(OP.i64_sub).set(A0);
  c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(base).op(OP.i64_sub).set(A1);
  checkRange(A0, A2, fb);
  checkRange(A1, A2, fb);
  // 8-byte word loop while A2 >= 8
  const wdone = c.open(OP.block);
  const wlp = c.open(OP.loop);
  c.get(A2).i64(8).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - wdone);
  c.get(A0).mem(OP.i64_load, 0, 0).get(A1).mem(OP.i64_load, 0, 0).op(OP.i64_ne).op(OP.br_if, c.level - 1 - wdone);
  c.get(A0).i64(8).op(OP.i64_add).set(A0);
  c.get(A1).i64(8).op(OP.i64_add).set(A1);
  c.get(A2).i64(8).op(OP.i64_sub).set(A2);
  c.op(OP.br, c.level - 1 - wlp);
  c.end();
  c.end();
  // Byte loop for mismatch or remaining tail
  const bdone = c.open(OP.block);
  const blp = c.open(OP.loop);
  c.get(A2).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - bdone);
  c.get(A0).mem(OP.i32_load8_u, 0, 0).tee(P0).get(A1).mem(OP.i32_load8_u, 0, 0).tee(P1).op(OP.i32_ne).open(OP.if);
  c.get(P_S).get(P0).get(P1).op(OP.i32_sub, OP.i64_extend_i32_s).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(A0).i64(1).op(OP.i64_add).set(A0);
  c.get(A1).i64(1).op(OP.i64_add).set(A1);
  c.get(A2).i64(1).op(OP.i64_sub).set(A2);
  c.op(OP.br, c.level - 1 - blp);
  c.end();
  c.end();
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 7: strlen(s=X0)
  c.get(KIND).i32(7).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(base).op(OP.i64_sub).tee(A0).set(A1);
  c.get(A0).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(A0).get(SZ).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  const slp = c.open(OP.loop);
  c.get(A1).get(SZ).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(A1).mem(OP.i32_load8_u, 0, 0).op(OP.i32_eqz).open(OP.if);
  c.get(P_S).get(A1).get(A0).op(OP.i64_sub).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(A1).i64(1).op(OP.i64_add).set(A1);
  c.op(OP.br, c.level - 1 - slp);
  c.end();
  c.end();

  // Kind 8: pthread_getspecific(key=X0)
  c.get(KIND).i32(8).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).tee(A0).i64(768).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(P_S).mem(OP.i64_load, 1, STPIDRRO).i64(base).op(OP.i64_sub).get(A0).i64(3).op(OP.i64_shl).op(OP.i64_add).set(T0);
  c.get(T0).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(T0).i64(8).op(OP.i64_add).get(SZ).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(P_S).get(T0).mem(OP.i64_load, 0, 0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 9, 10, 11: os_unfair_lock_{lock, trylock, unlock}(lock=X0)
  c.get(KIND).i32(11).op(OP.i32_le_u).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(base).op(OP.i64_sub).set(A0);
  c.i64(4).set(A2);
  checkAlign4(A0, fb);
  checkRange(A0, A2, fb);
  checkWritablePages(A0, A2, fb);
  loadMePort(fb);
  if (shared) {
    // Kind 9: lock (atomic cmpxchg 0 -> ME)
    c.get(KIND).i32(9).op(OP.i32_eq).open(OP.if);
    c.get(A0).i32(0).get(ME).atomic(ATOMIC.i32_rmw_cmpxchg, 0, 0, 2).op(OP.br_if, c.level - 1 - fb);
    c.i32(0).op(OP.return);
    c.end();
    // Kind 10: trylock (atomic cmpxchg 0 -> ME)
    c.get(KIND).i32(10).op(OP.i32_eq).open(OP.if);
    c.get(P_S).get(A0).i32(0).get(ME).atomic(ATOMIC.i32_rmw_cmpxchg, 0, 0, 2).op(OP.i32_eqz, OP.i64_extend_i32_u).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    c.end();
    // Kind 11: unlock (no waiters and atomic cmpxchg ME -> 0). A thread that waits for this lock sets the waiters bit in the word itself (libsystem/pthread.js
    // UNFAIR_WAITERS) before it sleeps, so the exchange fails and JavaScript's unlock wakes it: the process-wide count read first could miss a thread that
    // began to wait between that read and the exchange.
    c.i32(lockWaitersAt).atomic(ATOMIC.i32_load, 1, 0, 2).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).get(ME).i32(0).atomic(ATOMIC.i32_rmw_cmpxchg, 0, 0, 2).get(ME).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
    c.i32(0).op(OP.return);
  } else {
    c.get(A0).mem(OP.i32_load, 0, 0).set(P0);
    // Kind 9: lock (uncontended: *lock == 0 -> *lock = me)
    c.get(KIND).i32(9).op(OP.i32_eq).open(OP.if);
    c.get(P0).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).get(ME).mem(OP.i32_store, 0, 0);
    c.i32(0).op(OP.return);
    c.end();
    // Kind 10: trylock (*lock == 0 -> *lock = me, X0 = 1; else X0 = 0)
    c.get(KIND).i32(10).op(OP.i32_eq).open(OP.if);
    c.get(P0).op(OP.i32_eqz).open(OP.if);
    c.get(A0).get(ME).mem(OP.i32_store, 0, 0);
    c.get(P_S).i64(1).mem(OP.i64_store, 1, SX);
    c.else();
    c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
    c.end();
    c.i32(0).op(OP.return);
    c.end();
    // Kind 11: unlock (no waiters and *lock == me -> *lock = 0)
    c.i32(lockWaitersAt).mem(OP.i32_load, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.get(P0).get(ME).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).i32(0).mem(OP.i32_store, 0, 0);
    c.i32(0).op(OP.return);
  }
  c.end();

  // Kind 12: malloc_size / malloc_usable_size(ptr=X0) -> header [ptr-8]==HEAP_USED (0x4d42414c) ? [ptr-16] (u64) : 0
  c.get(KIND).i32(12).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).tee(A0).op(OP.i64_eqz).open(OP.if);
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(A0).i64(base).op(OP.i64_sub).i64(16).op(OP.i64_sub).set(T0);
  c.get(T0).i64(4096).op(OP.i64_ge_u).get(T0).i64(16).op(OP.i64_add).get(SZ).op(OP.i64_le_u).op(OP.i32_and).open(OP.if);
  c.get(T0).mem(OP.i32_load, 0, 8).i32(0x4d42414c).op(OP.i32_eq).open(OP.if);
  c.get(P_S).get(T0).mem(OP.i64_load, 0, 0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.end();
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 13: pthread_self() -> [tpidrro + 0]
  c.get(KIND).i32(13).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, STPIDRRO).i64(base).op(OP.i64_sub).set(T0);
  c.get(T0).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(T0).i64(8).op(OP.i64_add).get(SZ).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(P_S).get(T0).mem(OP.i64_load, 0, 0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 14: pthread_setspecific(key=X0, val=X1)
  c.get(KIND).i32(14).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).tee(A0).i64(768).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(P_S).mem(OP.i64_load, 1, STPIDRRO).i64(base).op(OP.i64_sub).get(A0).i64(3).op(OP.i64_shl).op(OP.i64_add).set(T0);
  c.i64(8).set(A2);
  checkRange(T0, A2, fb);
  checkWritablePages(T0, A2, fb);
  c.get(T0).get(P_S).mem(OP.i64_load, 1, SX + 8).mem(OP.i64_store, 0, 0);
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 15 & 16: strcmp(a=X0, b=X1) / strncmp(a=X0, b=X1, n=X2)
  c.get(KIND).i32(16).op(OP.i32_le_u).open(OP.if);
  c.get(KIND).i32(16).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX + 16).tee(A2).op(OP.i64_eqz).open(OP.if);
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.else();
  c.i64(-1).set(A2);   // unsigned max: unlimited
  c.end();
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(base).op(OP.i64_sub).set(A0);
  c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(base).op(OP.i64_sub).set(A1);
  c.get(A0).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(A1).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
  const cdone = c.open(OP.block);
  const clp = c.open(OP.loop);
  c.get(A2).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - cdone);
  c.get(A0).get(SZ).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(A1).get(SZ).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(A0).mem(OP.i32_load8_u, 0, 0).tee(P0).get(A1).mem(OP.i32_load8_u, 0, 0).tee(P1).op(OP.i32_ne).open(OP.if);
  c.get(P_S).get(P0).get(P1).op(OP.i32_sub, OP.i64_extend_i32_s).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(P0).op(OP.i32_eqz).op(OP.br_if, c.level - 1 - cdone);
  c.get(A0).i64(1).op(OP.i64_add).set(A0);
  c.get(A1).i64(1).op(OP.i64_add).set(A1);
  c.get(A2).i64(1).op(OP.i64_sub).set(A2);
  c.op(OP.br, c.level - 1 - clp);
  c.end();
  c.end();
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 17: tlv_get_addr(descriptor=X0) -> block = [tpidrro + 8 * [desc + 8]]; if block != 0 return block + [desc + 16]
  c.get(KIND).i32(17).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(base).op(OP.i64_sub).set(A0);
  c.i64(24).set(A2);
  checkRange(A0, A2, fb);
  c.get(A0).mem(OP.i64_load, 0, 8).tee(A1).i64(768).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(P_S).mem(OP.i64_load, 1, STPIDRRO).i64(base).op(OP.i64_sub).get(A1).i64(3).op(OP.i64_shl).op(OP.i64_add).set(T0);
  c.get(T0).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(T0).i64(8).op(OP.i64_add).get(SZ).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(T0).mem(OP.i64_load, 0, 0).tee(T1).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - fb);
  c.get(P_S).get(T1).get(A0).mem(OP.i64_load, 0, 16).op(OP.i64_add).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 18: malloc_good_size(size=X0) -> size <= 16 ? 16 : (size + 15) & ~15
  c.get(KIND).i32(18).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).tee(A0).i64(0x00ffffffffffffe0n).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(A0).i64(16).op(OP.i64_le_u).open(OP.if);
  c.get(P_S).i64(16).mem(OP.i64_store, 1, SX);
  c.else();
  c.get(P_S).get(A0).i64(15).op(OP.i64_add).i64(-16).op(OP.i64_and).mem(OP.i64_store, 1, SX);
  c.end();
  c.i32(0).op(OP.return);
  c.end();

  // Kind 19: malloc_default_zone() -> [defaultZoneAt] if already created, else fallback to JS
  c.get(KIND).i32(19).op(OP.i32_eq).open(OP.if);
  c.i32(defaultZoneAt).mem(OP.i64_load, 1, 0).tee(T0).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - fb);
  c.get(P_S).get(T0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 20, 21, 23, 24, 38: malloc / calloc / malloc_zone_malloc / malloc_zone_calloc / malloc_zone_malloc_with_options (<= 4096 B)
  if (heapStateAt) {
    c.get(KIND).i32(20).op(OP.i32_eq)
      .get(KIND).i32(21).op(OP.i32_eq, OP.i32_or)
      .get(KIND).i32(23).op(OP.i32_eq, OP.i32_or)
      .get(KIND).i32(24).op(OP.i32_eq, OP.i32_or)
      .get(KIND).i32(38).op(OP.i32_eq, OP.i32_or)
      .open(OP.if);
    // Disable fast path when LAB_HEAP_HISTORY is enabled
    c.i32(heapStateAt + HS.HISTORY).mem(OP.i32_load, 1, 0).op(OP.br_if, c.level - 1 - fb);
    // Zone variants (23, 24, 38): require zone === 0 || zone === defaultZone || zone === heapZone
    c.get(KIND).i32(23).op(OP.i32_ge_u).open(OP.if);
    c.i32(heapStateAt + HS.DEFAULT_ZONE).mem(OP.i64_load, 1, 0).tee(T0).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - fb);
    c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).tee(T1).op(OP.i64_eqz).op(OP.i32_eqz).open(OP.if);
    c.get(T1).get(T0).op(OP.i64_ne)
      .get(T1).i32(heapStateAt + HS.HEAP_ZONE).mem(OP.i64_load, 1, 0).op(OP.i64_ne, OP.i32_and)
      .op(OP.br_if, c.level - 1 - fb);
    c.end();
    c.end();
    // Compute requested size into A2 and clear flag into ME
    c.get(KIND).i32(20).op(OP.i32_eq).open(OP.if);
    c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).set(A2);
    c.i32(0).set(ME);
    c.else();
    c.get(KIND).i32(23).op(OP.i32_eq).open(OP.if);
    c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(0x00ffffffffffffffn).op(OP.i64_and).set(A2);
    c.i32(0).set(ME);
    c.else();
    c.get(KIND).i32(38).op(OP.i32_eq).open(OP.if);
    // malloc_zone_malloc_with_options(zone=X0, align=X1, size=X2, opts=X3): require align <= 16; bit 0 is CLEAR
    c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(16).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
    c.get(P_S).mem(OP.i64_load, 1, SX + 24).op(OP.i32_wrap_i64).i32(1).op(OP.i32_and).set(ME);
    c.get(P_S).mem(OP.i64_load, 1, SX + 16).i64(0x00ffffffffffffffn).op(OP.i64_and).set(A2);
    c.else();
    // Calloc: kind 21 uses X0*X1, kind 24 uses X1*X2
    c.get(KIND).i32(21).op(OP.i32_eq).open(OP.if);
    c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).set(A0);
    c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(0x00ffffffffffffffn).op(OP.i64_and).set(A1);
    c.else();
    c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(0x00ffffffffffffffn).op(OP.i64_and).set(A0);
    c.get(P_S).mem(OP.i64_load, 1, SX + 16).i64(0x00ffffffffffffffn).op(OP.i64_and).set(A1);
    c.end();
    // Guard against multiplication overflow before computing A0 * A1
    c.get(A0).i64(WASM_HEAP_MAX).op(OP.i64_gt_u).get(A1).i64(WASM_HEAP_MAX).op(OP.i64_gt_u, OP.i32_or).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).get(A1).op(OP.i64_mul).set(A2);
    c.i32(1).set(ME);
    c.end();
    c.end();
    c.end();
    // Large allocations (> 4096 B) fall back to JS
    c.get(A2).i64(WASM_HEAP_MAX).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - fb);
    // Round up to 16-byte class (min 16)
    c.get(A2).i64(16).op(OP.i64_le_u).open(OP.if);
    c.i64(16).set(A2);
    c.else();
    c.get(A2).i64(15).op(OP.i64_add).i64(-16).op(OP.i64_and).set(A2);
    c.end();
    // CLS = state address of freelist slot: heapStateAt + HS.FREELISTS + ((size >> 4) - 1) * 8
    c.get(A2).op(OP.i32_wrap_i64).i32(4).op(OP.i32_shr_u).i32(1).op(OP.i32_sub).i32(3).op(OP.i32_shl).i32(heapStateAt + HS.FREELISTS).op(OP.i32_add).set(CLS);
    // Lock shared heap state while popping freelist or bumping arena
    tryLockHeap(fb);
    const mFb = shared ? c.open(OP.block) : fb;
    // Try freelist pop first
    c.get(CLS).mem(OP.i64_load, 1, 0).tee(T0).op(OP.i64_eqz).open(OP.if);
    // Freelist empty -> bump from active 1 MiB arena
    c.i32(heapStateAt + HS.ARENA).mem(OP.i64_load, 1, 0).tee(A1).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - mFb);
    c.get(A1).get(A2).op(OP.i64_add).i64(16).op(OP.i64_add).tee(T0).i32(heapStateAt + HS.ARENA_END).mem(OP.i64_load, 1, 0).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - mFb);
    // Check guest range and writable pages for [arena - base, arena - base + size + 16)
    c.get(A1).i64(base).op(OP.i64_sub).set(T1);
    c.get(A2).i64(16).op(OP.i64_add).set(A0);
    checkRange(T1, A0, mFb);
    checkWritablePages(T1, A0, mFb);
    // Commit arena bump: state.arena = A1 + size + 16 (= T0); payload ptr T0 = A1 + 16
    c.i32(heapStateAt + HS.ARENA).get(T0).mem(OP.i64_store, 1, 0);
    c.get(A1).i64(16).op(OP.i64_add).set(T0);
    c.get(T1).i64(16).op(OP.i64_add).set(A0);
    c.else();
    // Freelist hit: T0 = payload guest addr; T1 = header offset; A0 = payload offset
    c.get(T0).i64(base).op(OP.i64_sub).tee(A0).i64(16).op(OP.i64_sub).set(T1);
    c.get(A2).i64(16).op(OP.i64_add).set(A1);
    checkRange(T1, A1, mFb);
    checkWritablePages(T1, A1, mFb);
    // Pop head: state[CLS] = guest.i64[A0]
    c.get(CLS).get(A0).mem(OP.i64_load, 0, 0).mem(OP.i64_store, 1, 0);
    c.end();
    // Write 16-byte block header: [T1]=size, [T1+8]=HEAP_USED (0x4d42414c), [T1+12]=0 (normal flag)
    c.get(T1).get(A2).mem(OP.i64_store, 0, 0);
    c.get(T1).i32(0x4d42414c).mem(OP.i32_store, 0, 8);
    c.get(T1).i32(0).mem(OP.i32_store, 0, 12);
    // Update live / peak / blocks stats while holding lock
    c.i32(heapStateAt + HS.LIVE).mem(OP.i64_load, 1, 0).get(A2).op(OP.i64_add).set(A1);
    c.i32(heapStateAt + HS.LIVE).get(A1).mem(OP.i64_store, 1, 0);
    c.get(A1).i32(heapStateAt + HS.PEAK).mem(OP.i64_load, 1, 0).op(OP.i64_gt_u).open(OP.if);
    c.i32(heapStateAt + HS.PEAK).get(A1).mem(OP.i64_store, 1, 0);
    c.end();
    c.i32(heapStateAt + HS.BLOCKS).i32(heapStateAt + HS.BLOCKS).mem(OP.i64_load, 1, 0).i64(1).op(OP.i64_add).mem(OP.i64_store, 1, 0);
    unlockHeap();
    // Zero payload for calloc (block is exclusively ours now, outside lock)
    c.get(ME).open(OP.if);
    c.get(A0).i32(0).get(A2).op(0xfc, 0x0b, 0x00);
    c.end();
    // Return payload address in X0
    c.get(P_S).get(T0).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    if (shared) { c.end(); unlockHeap(); c.op(OP.br, c.level - 1 - fb); }
    c.end();

    // Kind 22, 25: free / malloc_type_free / malloc_zone_free / malloc_zone.free / malloc_zone.free_definite_size
    c.get(KIND).i32(22).op(OP.i32_eq).get(KIND).i32(25).op(OP.i32_eq, OP.i32_or).open(OP.if);
    c.get(KIND).i32(22).op(OP.i32_eq).open(OP.if);
    c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).set(T0);
    c.else();
    c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(0x00ffffffffffffffn).op(OP.i64_and).set(T0);
    c.end();
    // free(NULL) is a no-op
    c.get(T0).op(OP.i64_eqz).open(OP.if);
    c.i32(0).op(OP.return);
    c.end();
    c.i32(heapStateAt + HS.HISTORY).mem(OP.i32_load, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.get(T0).i64(base).op(OP.i64_sub).tee(A0).i64(16).op(OP.i64_sub).set(T1);
    c.i64(24).set(A1);
    checkRange(T1, A1, fb);
    // Require HEAP_USED mark and flags == 0 (normal 16B-aligned default-zone block)
    c.get(T1).mem(OP.i32_load, 0, 8).i32(0x4d42414c).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
    c.get(T1).mem(OP.i32_load, 0, 12).op(OP.br_if, c.level - 1 - fb);
    // Require small size class: 16 <= size <= 4096 and (size & 15) == 0
    c.get(T1).mem(OP.i64_load, 0, 0).tee(A2).i64(16).op(OP.i64_lt_u)
      .get(A2).i64(WASM_HEAP_MAX).op(OP.i64_gt_u, OP.i32_or)
      .get(A2).i64(15).op(OP.i64_and, OP.i64_eqz, OP.i32_eqz, OP.i32_or)
      .op(OP.br_if, c.level - 1 - fb);
    checkWritablePages(T1, A1, fb);
    tryLockHeap(fb);
    // Re-check HEAP_USED inside lock in shared mode to prevent double-free races
    if (shared) {
      c.get(T1).mem(OP.i32_load, 0, 8).i32(0x4d42414c).op(OP.i32_ne).open(OP.if);
      unlockHeap();
      c.op(OP.br, c.level - 1 - fb);
      c.end();
    }
    // Mark HEAP_FREE (0x4642414c) and push onto intrusive freelist
    c.get(T1).i32(0x4642414c).mem(OP.i32_store, 0, 8);
    c.get(A2).op(OP.i32_wrap_i64).i32(4).op(OP.i32_shr_u).i32(1).op(OP.i32_sub).i32(3).op(OP.i32_shl).i32(heapStateAt + HS.FREELISTS).op(OP.i32_add).set(CLS);
    c.get(A0).get(CLS).mem(OP.i64_load, 1, 0).mem(OP.i64_store, 0, 0);
    c.get(CLS).get(T0).mem(OP.i64_store, 1, 0);
    c.i32(heapStateAt + HS.LIVE).i32(heapStateAt + HS.LIVE).mem(OP.i64_load, 1, 0).get(A2).op(OP.i64_sub).mem(OP.i64_store, 1, 0);
    c.i32(heapStateAt + HS.BLOCKS).i32(heapStateAt + HS.BLOCKS).mem(OP.i64_load, 1, 0).i64(1).op(OP.i64_sub).mem(OP.i64_store, 1, 0);
    unlockHeap();
    c.i32(0).op(OP.return);
    c.end();

    // Kind 26, 27, 28: pthread_mutex_{lock, trylock, unlock}(mutex=X0)
    c.get(KIND).i32(26).op(OP.i32_ge_u).get(KIND).i32(28).op(OP.i32_le_u, OP.i32_and).open(OP.if);
    c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).i64(base).op(OP.i64_sub).set(A0);
    c.i64(20).set(A2);
    checkAlign4(A0, fb);
    checkRange(A0, A2, fb);
    checkWritablePages(A0, A2, fb);
    loadMePort(fb);
    // tid = (ME - 0x100000) >>> 2; require valid port >= 0x100000 and multiple of 4
    c.get(ME).i32(0x100000).op(OP.i32_lt_u).get(ME).i32(3).op(OP.i32_and, OP.i32_or).op(OP.br_if, c.level - 1 - fb);
    c.get(ME).i32(0x100000).op(OP.i32_sub).i32(2).op(OP.i32_shr_u).set(ME);
    c.get(KIND).i32(28).op(OP.i32_ne).open(OP.if);
    // lock / trylock: fast path when unowned (owner == 0)
    if (shared) {
      c.get(A0).i32(0).get(ME).atomic(ATOMIC.i32_rmw_cmpxchg, 0, 8, 2).op(OP.br_if, c.level - 1 - fb);
    } else {
      c.get(A0).mem(OP.i32_load, 0, 8).op(OP.br_if, c.level - 1 - fb);
      c.get(A0).get(ME).mem(OP.i32_store, 0, 8);
    }
    c.get(A0).i32(1).mem(OP.i32_store, 0, 12);
    c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    c.else();
    // unlock: require owner == me
    if (shared) c.get(A0).atomic(ATOMIC.i32_load, 0, 8, 2).set(P0);
    else c.get(A0).mem(OP.i32_load, 0, 8).set(P0);
    c.get(P0).get(ME).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).mem(OP.i32_load, 0, 12).tee(P1).i32(1).op(OP.i32_gt_u).open(OP.if);
    // Recursive count > 1: decrement without waking
    c.get(A0).get(P1).i32(1).op(OP.i32_sub).mem(OP.i32_store, 0, 12);
    c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    c.end();
    // Final unlock: if any thread is waiting on a mutex, fall back to JS to wake()
    if (shared) c.i32(heapStateAt + HS.MUTEX_WAITERS).atomic(ATOMIC.i32_load, 1, 0, 2).op(OP.br_if, c.level - 1 - fb);
    else c.i32(heapStateAt + HS.MUTEX_WAITERS).mem(OP.i32_load, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).i32(0).mem(OP.i32_store, 0, 12);
    if (shared) c.get(A0).i32(0).atomic(ATOMIC.i32_store, 0, 8, 2);
    else c.get(A0).i32(0).mem(OP.i32_store, 0, 8);
    c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    c.end();
    c.end();
  }

  // Kind 29: memchr(s=X0, c=X1, len=X2)
  c.get(KIND).i32(29).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX + 16).tee(A2).op(OP.i64_eqz).open(OP.if);
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).tee(T0).i64(base).op(OP.i64_sub).tee(A0).set(A1);
  checkRange(A0, A2, fb);
  c.get(P_S).mem(OP.i64_load, 1, SX + 8).op(OP.i32_wrap_i64).i32(0xff).op(OP.i32_and).set(ME);
  const mdone = c.open(OP.block);
  const mlp = c.open(OP.loop);
  c.get(A2).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - mdone);
  c.get(A1).mem(OP.i32_load8_u, 0, 0).get(ME).op(OP.i32_eq).open(OP.if);
  c.get(P_S).get(T0).get(A1).get(A0).op(OP.i64_sub).op(OP.i64_add).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(A1).i64(1).op(OP.i64_add).set(A1);
  c.get(A2).i64(1).op(OP.i64_sub).set(A2);
  c.op(OP.br, c.level - 1 - mlp);
  c.end();
  c.end();
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 30: strcpy(dst=X0, src=X1)
  c.get(KIND).i32(30).op(OP.i32_eq).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).i64(base).op(OP.i64_sub).set(A0);
  c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(0x00ffffffffffffffn).op(OP.i64_and).i64(base).op(OP.i64_sub).tee(A1).set(T0);
  c.get(A1).i64(4096).op(OP.i64_lt_u).op(OP.br_if, c.level - 1 - fb);
  c.get(A1).get(SZ).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  const cpyDone = c.open(OP.block);
  const cpyLp = c.open(OP.loop);
  c.get(T0).get(SZ).op(OP.i64_ge_u).op(OP.br_if, c.level - 1 - fb);
  c.get(T0).mem(OP.i32_load8_u, 0, 0).op(OP.i32_eqz).op(OP.br_if, c.level - 1 - cpyDone);
  c.get(T0).i64(1).op(OP.i64_add).set(T0);
  c.op(OP.br, c.level - 1 - cpyLp);
  c.end();
  c.end();
  c.get(T0).get(A1).op(OP.i64_sub).i64(1).op(OP.i64_add).set(A2);   // len + 1 (includes NUL)
  checkRange(A0, A2, fb);
  checkWritablePages(A0, A2, fb);
  c.get(A0).get(A1).get(A2).op(0xfc, 0x0a, 0x00, 0x00);
  c.i32(0).op(OP.return);
  c.end();

  // Kind 31 & 32: os_signpost_enabled(log=X0) / os_log_type_enabled(log=X0, type=X1)
  c.get(KIND).i32(31).op(OP.i32_eq).get(KIND).i32(32).op(OP.i32_eq, OP.i32_or).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).tee(T0).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - fb);
  c.get(T0).i64(base).op(OP.i64_sub).set(A0);
  c.i64(64).set(A2);
  checkRange(A0, A2, fb);
  c.get(A0).mem(OP.i32_load, 0, 56).i32(0x4c4f4721).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
  c.get(A0).mem(OP.i32_load, 0, 60).set(P0);
  c.get(KIND).i32(31).op(OP.i32_eq).open(OP.if);
  c.get(P_S).get(P0).i32(1).op(OP.i32_shr_u).i32(1).op(OP.i32_and, OP.i64_extend_i32_u).mem(OP.i64_store, 1, SX);
  c.else();
  c.get(P_S).get(P0).i32(1).op(OP.i32_and)
    .get(P_S).mem(OP.i64_load, 1, SX + 8).op(OP.i32_wrap_i64).i32(0xff).op(OP.i32_and).i32(2).op(OP.i32_ne, OP.i32_and, OP.i64_extend_i32_u)
    .mem(OP.i64_store, 1, SX);
  c.end();
  c.i32(0).op(OP.return);
  c.end();

  // Kind 33: pthread_main_np() -> ME == mainThreadPort ? 1 : 0
  if (mainThreadPort) {
    c.get(KIND).i32(33).op(OP.i32_eq).open(OP.if);
    loadMePort(fb);
    c.get(P_S).get(ME).i32(mainThreadPort).op(OP.i32_eq, OP.i64_extend_i32_u).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    c.end();
  }

  // Kind 34, 35, 36: os_unfair_recursive_lock_{lock_with_options, unlock, tryunlock4objc}(lock=X0)
  c.get(KIND).i32(34).op(OP.i32_ge_u).get(KIND).i32(36).op(OP.i32_le_u, OP.i32_and).open(OP.if);
  c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).i64(base).op(OP.i64_sub).set(A0);
  c.i64(8).set(A2);
  checkAlign4(A0, fb);
  checkRange(A0, A2, fb);
  checkWritablePages(A0, A2, fb);
  loadMePort(fb);
  if (shared) c.get(A0).atomic(ATOMIC.i32_load, 0, 0, 2).set(P0);
  else c.get(A0).mem(OP.i32_load, 0, 0).set(P0);
  c.get(KIND).i32(34).op(OP.i32_eq).open(OP.if);
  // lock_with_options: if owner == ME, count++; else if owner == 0, owner = ME, count = 0; else contended -> fb
  c.get(P0).get(ME).op(OP.i32_eq).open(OP.if);
  c.get(A0).get(A0).mem(OP.i32_load, 0, 4).i32(1).op(OP.i32_add).mem(OP.i32_store, 0, 4);
  c.i32(0).op(OP.return);
  c.end();
  if (shared) {
    c.get(A0).i32(0).get(ME).atomic(ATOMIC.i32_rmw_cmpxchg, 0, 0, 2).op(OP.br_if, c.level - 1 - fb);
  } else {
    c.get(P0).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).get(ME).mem(OP.i32_store, 0, 0);
  }
  c.get(A0).i32(0).mem(OP.i32_store, 0, 4);
  c.i32(0).op(OP.return);
  c.else();
  c.get(KIND).i32(35).op(OP.i32_eq).open(OP.if);
  // unlock: if count > 0, count--; else require owner == ME and no waiters, then owner = 0
  c.get(P0).get(ME).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
  c.get(A0).mem(OP.i32_load, 0, 4).tee(P1).open(OP.if);
  c.get(A0).get(P1).i32(1).op(OP.i32_sub).mem(OP.i32_store, 0, 4);
  c.i32(0).op(OP.return);
  c.end();
  if (shared) {   // compare-and-exchange from the bare owner: a waiter sets the waiters bit in the word (libsystem/pthread.js UNFAIR_WAITERS), and then the unlock is JavaScript's, which wakes it
    c.i32(lockWaitersAt).atomic(ATOMIC.i32_load, 1, 0, 2).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).get(ME).i32(0).atomic(ATOMIC.i32_rmw_cmpxchg, 0, 0, 2).get(ME).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
  } else {
    c.i32(lockWaitersAt).mem(OP.i32_load, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).i32(0).mem(OP.i32_store, 0, 0);
  }
  c.i32(0).op(OP.return);
  c.else();
  // tryunlock4objc: if owner != ME -> return 0; else if count > 0, count--, return 1; else if no waiters, owner = 0, return 1
  c.get(P0).i32(-2).op(OP.i32_and).get(ME).op(OP.i32_ne).open(OP.if);   // the owner, without the waiters bit (libsystem/pthread.js UNFAIR_WAITERS)
  c.get(P_S).i64(0).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.get(A0).mem(OP.i32_load, 0, 4).tee(P1).open(OP.if);
  c.get(A0).get(P1).i32(1).op(OP.i32_sub).mem(OP.i32_store, 0, 4);
  c.get(P_S).i64(1).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  if (shared) {   // compare-and-exchange from the bare owner: a waiter sets the waiters bit in the word (libsystem/pthread.js UNFAIR_WAITERS), and then the unlock is JavaScript's, which wakes it
    c.i32(lockWaitersAt).atomic(ATOMIC.i32_load, 1, 0, 2).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).get(ME).i32(0).atomic(ATOMIC.i32_rmw_cmpxchg, 0, 0, 2).get(ME).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
  } else {
    c.i32(lockWaitersAt).mem(OP.i32_load, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.get(A0).i32(0).mem(OP.i32_store, 0, 0);
  }
  c.get(P_S).i64(1).mem(OP.i64_store, 1, SX);
  c.i32(0).op(OP.return);
  c.end();
  c.end();
  c.end();

  // Kind 37: realloc / reallocf / malloc_type_realloc(ptr=X0, size=X1)
  if (heapStateAt) {
    c.get(KIND).i32(37).op(OP.i32_eq).open(OP.if);
    c.i32(heapStateAt + HS.HISTORY).mem(OP.i32_load, 1, 0).op(OP.br_if, c.level - 1 - fb);
    c.get(P_S).mem(OP.i64_load, 1, SX).i64(0x00ffffffffffffffn).op(OP.i64_and).tee(T2).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - fb);
    c.get(P_S).mem(OP.i64_load, 1, SX + 8).i64(0x00ffffffffffffffn).op(OP.i64_and).tee(A2).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - fb);
    // Validate old block header: T2 = oldGuestPtr, T3 = oldPayloadOff, T1 = oldHeaderOff, A1 = oldSize
    c.get(T2).i64(base).op(OP.i64_sub).tee(T3).i64(16).op(OP.i64_sub).set(T1);
    c.i64(24).set(A0);
    checkRange(T1, A0, fb);
    c.get(T1).mem(OP.i32_load, 0, 8).i32(0x4d42414c).op(OP.i32_ne).op(OP.br_if, c.level - 1 - fb);
    c.get(T1).mem(OP.i32_load, 0, 12).op(OP.br_if, c.level - 1 - fb);
    c.get(T1).mem(OP.i64_load, 0, 0).set(A1);
    // Fast path A: size <= oldSize -> keep in place!
    c.get(A2).get(A1).op(OP.i64_le_u).open(OP.if);
    c.get(P_S).get(T2).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    c.end();
    // Fast path B: grow within small classes (oldSize and newSize <= 4096)
    c.get(A2).i64(WASM_HEAP_MAX).op(OP.i64_gt_u)
      .get(A1).i64(16).op(OP.i64_lt_u, OP.i32_or)
      .get(A1).i64(WASM_HEAP_MAX).op(OP.i64_gt_u, OP.i32_or)
      .get(A1).i64(15).op(OP.i64_and, OP.i64_eqz, OP.i32_eqz, OP.i32_or)
      .op(OP.br_if, c.level - 1 - fb);
    // Round A2 up to 16-byte class
    c.get(A2).i64(15).op(OP.i64_add).i64(-16).op(OP.i64_and).set(A2);
    // Check old payload is readable and old header+next is writable before modifying heap
    checkRange(T3, A1, fb);
    c.i64(24).set(A0);
    checkWritablePages(T1, A0, fb);
    tryLockHeap(fb);
    const rFb = shared ? c.open(OP.block) : fb;
    // Allocate new block of size A2: newGuestPtr -> T0, newPayloadOff -> A0
    c.get(A2).op(OP.i32_wrap_i64).i32(4).op(OP.i32_shr_u).i32(1).op(OP.i32_sub).i32(3).op(OP.i32_shl).i32(heapStateAt + HS.FREELISTS).op(OP.i32_add).set(CLS);
    c.get(CLS).mem(OP.i64_load, 1, 0).tee(T0).op(OP.i64_eqz).open(OP.if);
    // Arena bump
    c.i32(heapStateAt + HS.ARENA).mem(OP.i64_load, 1, 0).tee(T0).op(OP.i64_eqz).op(OP.br_if, c.level - 1 - rFb);
    c.get(T0).get(A2).op(OP.i64_add).i64(16).op(OP.i64_add).i32(heapStateAt + HS.ARENA_END).mem(OP.i64_load, 1, 0).op(OP.i64_gt_u).op(OP.br_if, c.level - 1 - rFb);
    c.get(T0).i64(base).op(OP.i64_sub).set(A0);   // newHeaderOff
    c.get(A2).i64(16).op(OP.i64_add).set(T1);
    checkRange(A0, T1, rFb);
    checkWritablePages(A0, T1, rFb);
    c.i32(heapStateAt + HS.ARENA).get(T0).get(A2).op(OP.i64_add).i64(16).op(OP.i64_add).mem(OP.i64_store, 1, 0);
    c.get(T0).i64(16).op(OP.i64_add).set(T0);   // newGuestPtr
    c.get(A0).i64(16).op(OP.i64_add).set(A0);   // newPayloadOff
    c.else();
    // Freelist hit
    c.get(T0).i64(base).op(OP.i64_sub).tee(A0).i64(16).op(OP.i64_sub).set(T1);
    c.get(A2).i64(16).op(OP.i64_add).set(T1);   // total bytes
    // Check [A0 - 16, A0 + A2)
    c.get(A0).i64(16).op(OP.i64_sub).set(A0);   // temporarily newHeaderOff
    checkRange(A0, T1, rFb);
    checkWritablePages(A0, T1, rFb);
    c.get(A0).i64(16).op(OP.i64_add).set(A0);   // restore newPayloadOff
    c.get(CLS).get(A0).mem(OP.i64_load, 0, 0).mem(OP.i64_store, 1, 0);
    c.end();
    // Write new header at [A0 - 16]
    c.get(A0).i64(16).op(OP.i64_sub).set(T1);
    c.get(T1).get(A2).mem(OP.i64_store, 0, 0);
    c.get(T1).i32(0x4d42414c).mem(OP.i32_store, 0, 8);
    c.get(T1).i32(0).mem(OP.i32_store, 0, 12);
    // Copy oldSize (A1) bytes from oldPayloadOff (T3) to newPayloadOff (A0)
    c.get(A0).get(T3).get(A1).op(0xfc, 0x0a, 0x00, 0x00);
    // Free old block: mark HEAP_FREE at [T3 - 16] and push T2 onto oldSize freelist
    c.get(T3).i64(16).op(OP.i64_sub).i32(0x4642414c).mem(OP.i32_store, 0, 8);
    c.get(A1).op(OP.i32_wrap_i64).i32(4).op(OP.i32_shr_u).i32(1).op(OP.i32_sub).i32(3).op(OP.i32_shl).i32(heapStateAt + HS.FREELISTS).op(OP.i32_add).set(CLS);
    c.get(T3).get(CLS).mem(OP.i64_load, 1, 0).mem(OP.i64_store, 0, 0);
    c.get(CLS).get(T2).mem(OP.i64_store, 1, 0);
    // Update live / peak: live += newSize - oldSize (blocks unchanged)
    c.i32(heapStateAt + HS.LIVE).mem(OP.i64_load, 1, 0).get(A2).op(OP.i64_add).get(A1).op(OP.i64_sub).set(T1);
    c.i32(heapStateAt + HS.LIVE).get(T1).mem(OP.i64_store, 1, 0);
    c.get(T1).i32(heapStateAt + HS.PEAK).mem(OP.i64_load, 1, 0).op(OP.i64_gt_u).open(OP.if);
    c.i32(heapStateAt + HS.PEAK).get(T1).mem(OP.i64_store, 1, 0);
    c.end();
    unlockHeap();
    c.get(P_S).get(T0).mem(OP.i64_store, 1, SX);
    c.i32(0).op(OP.return);
    if (shared) { c.end(); unlockHeap(); c.op(OP.br, c.level - 1 - fb); }
    c.end();
  }

  c.end();   // end fb block
  emitFallback();

  // Assemble single-function Wasm module importing m.g, m.s, m.z, m.j and exporting `h`.
  const mod = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
  sec(mod, 1, [1, 0x60, 2, T.i32, T.i32, 1, T.i32]);
  const imports = [4];
  str(imports, 'm'); str(imports, 'g');
  if (shared) { imports.push(0x02, 0x07, 0x00); uleb(imports, maxGuestPages); } else imports.push(0x02, 0x04, 0x00);
  str(imports, 'm'); str(imports, 's');
  if (shared) { imports.push(0x02, 0x03, 0x00); uleb(imports, maxStatePages); } else imports.push(0x02, 0x00, 0x00);
  str(imports, 'm'); str(imports, 'z'); imports.push(0x03, T.i64, 0x01);
  str(imports, 'm'); str(imports, 'j'); imports.push(0x00, 0x00);
  sec(mod, 2, imports);
  sec(mod, 3, [1, 0]);
  const exps = [1]; str(exps, 'h'); exps.push(0x00, 1);
  sec(mod, 7, exps);
  const body = [];
  // 2 local groups: 8 x i64, 5 x i32
  const head = [2, 8, T.i64, 5, T.i32];
  uleb(body, 1);
  uleb(body, head.length + c.b.length + 1);
  for (let i = 0; i < head.length; i++) body.push(head[i]);
  for (let i = 0; i < c.b.length; i++) body.push(c.b[i]);
  body.push(OP.end);
  sec(mod, 10, body);
  try {
    const inst = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(mod)), { m: { g: guestMemory, s: stateMemory, z: sizeGlobal, j: jsFallback } });
    return inst.exports.h;
  } catch {
    return null;
  }
}
