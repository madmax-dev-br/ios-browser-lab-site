// The virtual clock of a scripted run (macho/launch.js option `clock: 'virtual'`): guest-visible time that depends only on what the guest did, never on
// how fast the host ran it, so that a scripted run gives the same frames at any host speed.
// - Time advances by the instructions every thread of the process has executed (`nsPerInstruction`, 1 ns by default: a device-like 1 GHz of work).
// - Each explicit clock read by the guest (mach_absolute_time, clock_gettime, gettimeofday, time, clock, dispatch_time(NOW), CNTVCT_EL0) costs `readNs`
//   (50 ns). Instructions run in translated code count too, up to the lab call that reads the clock: the time is the same with or without translation.
// - When every thread waits for a time (a timed wait, a sleep, a dispatch timer), the clock jumps to the earliest one instead of the host sleeping.
// - The embedder can move it forward to a scripted event's time with advanceTo(ms).
// The hybrid mode (clock: 'hybrid', for a live app): the same while any thread can run, but while every thread waits, time passes with the host's, 1:1
// (idle(ms)): an idle app waits in real time, and a timer still cannot fire before the guest work that precedes it.
// The engine's own checks (wait predicates, the scheduler) read it with peek(), which costs nothing: how often they look depends on the host, so it must not
// move the clock. Wall time is `startEpochMs` plus the virtual time.
export class VirtualClock {
  constructor({ nsPerInstruction = 1, readNs = 50, startEpochMs = Date.now(), hybrid = false } = {}) {
    this.virtual = true; this.hybrid = hybrid; this.perStep = nsPerInstruction / 1e6; this.readMs = readNs / 1e6; this.epoch = startEpochMs; this.skew = 0; this.process = null;
    this.hostT0 = typeof performance === 'object' ? performance.now() : 0; this.idleMs = 0; this.advancedMs = 0;   // for the report only (stats): never read by the guest's time
  }
  /** How the device time compares with the host's since the clock was made (the run's report, macho/profile.js): device ms, host ms, the host time given while
   *  every thread waited (idle), the jumps to a timer (advanceTo) and the rest (instructions run and clock reads). */
  stats() { const deviceMs = this.peek(); return { mode: this.hybrid ? 'hybrid' : 'virtual', deviceMs, hostMs: (typeof performance === 'object' ? performance.now() : 0) - this.hostT0, idleMs: this.idleMs, advancedMs: this.advancedMs, workMs: deviceMs - this.idleMs - this.advancedMs }; }
  attach(process) { this.process = process; return this; }
  steps() { const p = this.process; if (!p) return 0; if (!p.threads) return p.cpu.steps + (p.cpu.inFlight ?? 0); let s = 0; for (const t of p.threads.threads.values()) s += t.cpu.steps + (t.cpu.inFlight ?? 0); return s; }   // inFlight: translated code's instructions during a lab call (engine/translate.js fastHost)
  /** ms since the start of the run, as the engine sees it (no read cost) */
  peek() { return this.skew + this.steps() * this.perStep; }
  /** ms, as the guest reads it: each read costs readNs */
  read() { this.skew += this.readMs; return this.peek(); }
  wall() { return this.epoch + this.peek(); }
  wallRead() { return this.epoch + this.read(); }
  /** the wall clock in ns as a BigInt, the epoch and the virtual time added as integers: as a float the sum of a 1.7e12 ms epoch and the virtual time
   *  keeps about a quarter of a microsecond, so a reading's microseconds depended on the epoch (two runs of the same work differed by 1 us) */
  wallReadNs() { return BigInt(Math.round(this.epoch * 1000)) * 1000n + BigInt(Math.round(this.read() * 1e6)); }   // the epoch on a whole microsecond: its fraction (an embedder may give one) would move which microsecond a reading falls in from run to run
  /** moves the clock forward to `ms` (never back) */
  advanceTo(ms) { const t = this.peek(); if (ms > t) { this.skew += ms - t; this.advancedMs += ms - t; } }
  /** the hybrid mode: every thread waited `ms` of host time */
  idle(ms) { if (ms > 0) { this.skew += ms; this.idleMs += ms; } }
}
