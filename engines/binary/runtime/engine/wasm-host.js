// Pure-Wasm fast path for the hottest libSystem host calls (PERFORMANCE-STUDY.md §4.6).
// Compiled once per Arm64Tier and installed as the translated regions' `m.h(S, index) -> i32` import.
// Handles __chkstk_darwin, memcpy/memmove, __memcpy_chk/__memmove_chk, memset/__memset_chk, bzero/__bzero,
// memcmp/bcmp, strlen, pthread_getspecific, and uncontended os_unfair_lock_{lock,trylock,unlock} directly
// over guest memory (m.g) and state memory (m.s) with zero Wasm->JS crossing. Any out-of-bounds access,
// code/watched page write, overflow, recursive lock, or lock contention falls back to the JS fastHost `m.j`.
import { Code, OP, T, uleb } from './wasm-emit.js?b=5abcca30d0cc3a46259a18fa0c016a33510e90d6';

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
};

const SX = 0, STPIDRRO = 832;
const ENC = new TextEncoder();
const sec = (out, id, body) => { out.push(id); uleb(out, body.length); for (let i = 0; i < body.length; i++) out.push(body[i]); };
const str = (out, s) => { const b = ENC.encode(s); uleb(out, b.length); for (let i = 0; i < b.length; i++) out.push(b[i]); };

/**
 * Builds the single Wasm dispatcher function `h(S: i32, index: i32) -> i32` for `tier`.
 * Returns `null` if bulk-memory/memory64 compilation fails (caller falls back to JS fastHost).
 */
export function buildWasmHost({ guestMemory, stateMemory, sizeGlobal, jsFallback, baseN, bitmapLimit, hostKindAt, lockWaitersAt, defaultZoneAt }) {
  // params: 0 = S (i32), 1 = index (i32)
  // locals (i64): 2=A0, 3=A1, 4=A2, 5=SZ, 6=T0, 7=T1
  // locals (i32): 8=KIND, 9=P0, 10=P1, 11=ME
  const P_S = 0, P_IDX = 1;
  const A0 = 2, A1 = 3, A2 = 4, SZ = 5, T0 = 6, T1 = 7;
  const KIND = 8, P0 = 9, P1 = 10, ME = 11;
  const base = BigInt(baseN);

  const c = new Code();
  const emitFallback = () => { c.get(P_S).get(P_IDX).op(OP.call, 0).op(OP.return); };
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
  checkRange(A0, A2, fb);
  checkWritablePages(A0, A2, fb);
  loadMePort(fb);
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

  c.end();   // end fb block
  emitFallback();

  // Assemble single-function Wasm module importing m.g, m.s, m.z, m.j and exporting `h`.
  const mod = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
  sec(mod, 1, [1, 0x60, 2, T.i32, T.i32, 1, T.i32]);
  const imports = [4];
  str(imports, 'm'); str(imports, 'g'); imports.push(0x02, 0x04, 0x00);
  str(imports, 'm'); str(imports, 's'); imports.push(0x02, 0x00, 0x00);
  str(imports, 'm'); str(imports, 'z'); imports.push(0x03, T.i64, 0x01);
  str(imports, 'm'); str(imports, 'j'); imports.push(0x00, 0x00);
  sec(mod, 2, imports);
  sec(mod, 3, [1, 0]);
  const exps = [1]; str(exps, 'h'); exps.push(0x00, 1);
  sec(mod, 7, exps);
  const body = [];
  // 2 local groups: 6 x i64, 4 x i32
  const head = [2, 6, T.i64, 4, T.i32];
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
