// Unified debugger controller bridging UI/extensions/MCP to worker debugOp.
export class DebuggerController {
  #engine = null;
  #ownerBreakpoints = new Map(); // owner -> Set<id>
  #listeners = new Set();

  constructor({ getEngine }) {
    this.#engine = getEngine;
  }

  #reqEngine() {
    const eng = this.#engine?.();
    if (!eng) throw Object.assign(new Error('No app is running.'), { code: 'no-app' });
    return eng;
  }

  onEvent(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  emitEvent(ev) {
    for (const fn of this.#listeners) {
      try { fn(ev); } catch { /* ignore */ }
    }
  }

  async attach() { return this.#reqEngine().debugOp('attach', {}); }
  async detach() { return this.#reqEngine().debugOp('detach', {}); }

  async setBreakpoint({ owner = null, ...spec } = {}) {
    const res = await this.#reqEngine().debugOp('setBreakpoint', spec);
    if (owner && res?.id) {
      let set = this.#ownerBreakpoints.get(owner);
      if (!set) { set = new Set(); this.#ownerBreakpoints.set(owner, set); }
      set.add(res.id);
    }
    return res;
  }

  async removeBreakpoint({ owner = null, ...args } = {}) {
    const res = await this.#reqEngine().debugOp('removeBreakpoint', args);
    if (owner && args.id) this.#ownerBreakpoints.get(owner)?.delete(args.id);
    return res;
  }

  async breakpoints() { return this.#reqEngine().debugOp('breakpoints', {}); }
  async pause() { return this.#reqEngine().debugOp('pause', {}); }
  async continue() { return this.#reqEngine().debugOp('continue', {}); }
  async step(mode = 'into') { return this.#reqEngine().debugOp('step', { mode }); }
  async runTo(address) { return this.#reqEngine().debugOp('runTo', { address }); }
  async threads() { return this.#reqEngine().debugOp('threads', {}); }
  async stack(args = {}) { return this.#reqEngine().debugOp('stack', args); }
  async locals(args = {}) { return this.#reqEngine().debugOp('locals', args); }
  async evaluate(args = {}) { return this.#reqEngine().debugOp('evaluate', args); }
  async setLocal(args = {}) { return this.#reqEngine().debugOp('setLocal', args); }

  async clearOwner(owner) {
    const set = this.#ownerBreakpoints.get(owner);
    if (!set?.size) return 0;
    const ids = [...set];
    this.#ownerBreakpoints.delete(owner);
    const eng = this.#engine?.();
    if (!eng) return 0;
    for (const id of ids) {
      try { await eng.debugOp('removeBreakpoint', { id }); } catch { /* ignore */ }
    }
    return ids.length;
  }
}
