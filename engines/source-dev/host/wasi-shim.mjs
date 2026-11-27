// A minimal WASI preview1 (wasi_snapshot_preview1) for the SwiftUI module, the same in
// the browser and in Node. There is no file system: stdout and stderr go to callbacks,
// clocks come from Date and performance, random bytes from crypto.getRandomValues.
// Every other call fails with ENOSYS and is reported once through `onUnsupported`.

const ESUCCESS = 0;
const EBADF = 8;
const EINVAL = 28;
const ENOSYS = 52;
const ESPIPE = 70;

export class WASIExit extends Error {
  constructor(code) {
    super(`WASI proc_exit(${code})`);
    this.code = code;
  }
}

export class WasiShim {
  constructor({ args = ['swiftui'], env = {}, stdout = () => {}, stderr = () => {}, onUnsupported = () => {} } = {}) {
    this.args = args;
    this.env = Object.entries(env).map(([k, v]) => `${k}=${v}`);
    this.out = { 1: stdout, 2: stderr };
    this.pending = { 1: '', 2: '' };
    this.decoders = { 1: new TextDecoder(), 2: new TextDecoder() };
    this.onUnsupported = onUnsupported;
    this.reported = new Set();
    this.memory = null;
  }

  setMemory(memory) {
    this.memory = memory;
  }

  view() {
    return new DataView(this.memory.buffer);
  }

  bytes() {
    return new Uint8Array(this.memory.buffer);
  }

  flush() {
    for (const fd of [1, 2]) {
      if (this.pending[fd]) {
        this.out[fd](this.pending[fd]);
        this.pending[fd] = '';
      }
    }
  }

  writeStrings(list, ptrs, buf) {
    const v = this.view();
    const enc = new TextEncoder();
    let p = buf;
    list.forEach((s, i) => {
      v.setUint32(ptrs + 4 * i, p, true);
      const b = enc.encode(s + '\0');
      this.bytes().set(b, p);
      p += b.length;
    });
    return ESUCCESS;
  }

  sizes(list, countPtr, sizePtr) {
    const v = this.view();
    const enc = new TextEncoder();
    v.setUint32(countPtr, list.length, true);
    v.setUint32(sizePtr, list.reduce((n, s) => n + enc.encode(s).length + 1, 0), true);
    return ESUCCESS;
  }

  nowNs(id) {
    if (id === 0) return BigInt(Date.now()) * 1000000n; // realtime
    return BigInt(Math.round(performance.now() * 1e6)); // monotonic, process and thread cpu time
  }

  get imports() {
    const shim = this;
    const known = {
      args_get: (ptrs, buf) => shim.writeStrings(shim.args, ptrs, buf),
      args_sizes_get: (c, s) => shim.sizes(shim.args, c, s),
      environ_get: (ptrs, buf) => shim.writeStrings(shim.env, ptrs, buf),
      environ_sizes_get: (c, s) => shim.sizes(shim.env, c, s),
      clock_res_get: (id, out) => {
        shim.view().setBigUint64(out, id === 0 ? 1000000n : 1000n, true);
        return ESUCCESS;
      },
      clock_time_get: (id, _precision, out) => {
        if (id < 0 || id > 3) return EINVAL;
        shim.view().setBigUint64(out, shim.nowNs(id), true);
        return ESUCCESS;
      },
      random_get: (buf, len) => {
        const bytes = shim.bytes();
        for (let off = 0; off < len; off += 65536) {
          crypto.getRandomValues(bytes.subarray(buf + off, buf + Math.min(len, off + 65536)));
        }
        return ESUCCESS;
      },
      fd_write: (fd, iovs, iovsLen, nwritten) => {
        if (fd !== 1 && fd !== 2) return EBADF;
        const v = shim.view();
        let total = 0;
        for (let i = 0; i < iovsLen; i++) {
          const ptr = v.getUint32(iovs + 8 * i, true);
          const len = v.getUint32(iovs + 8 * i + 4, true);
          shim.pending[fd] += shim.decoders[fd].decode(shim.bytes().slice(ptr, ptr + len), { stream: true });
          total += len;
        }
        let nl;
        while ((nl = shim.pending[fd].indexOf('\n')) >= 0) {
          shim.out[fd](shim.pending[fd].slice(0, nl));
          shim.pending[fd] = shim.pending[fd].slice(nl + 1);
        }
        v.setUint32(nwritten, total, true);
        return ESUCCESS;
      },
      fd_fdstat_get: (fd, out) => {
        if (fd > 2) return EBADF;
        const v = shim.view();
        v.setUint8(out, 2); // character device
        v.setUint16(out + 2, 0, true); // flags
        v.setBigUint64(out + 8, 0xffffffffffffffffn, true); // rights base
        v.setBigUint64(out + 16, 0xffffffffffffffffn, true); // rights inheriting
        return ESUCCESS;
      },
      fd_fdstat_set_flags: (fd) => (fd > 2 ? EBADF : ESUCCESS),
      fd_prestat_get: () => EBADF, // no preopened directories
      fd_prestat_dir_name: () => EBADF,
      fd_close: (fd) => (fd > 2 ? EBADF : ESUCCESS),
      fd_seek: (fd) => (fd > 2 ? EBADF : ESPIPE),
      fd_tell: (fd) => (fd > 2 ? EBADF : ESPIPE),
      fd_sync: (fd) => (fd > 2 ? EBADF : ESUCCESS),
      fd_read: (fd, _iovs, _len, nread) => {
        if (fd !== 0) return EBADF;
        shim.view().setUint32(nread, 0, true); // stdin is empty
        return ESUCCESS;
      },
      proc_exit: (code) => {
        shim.flush();
        throw new WASIExit(code);
      },
    };
    return new Proxy(known, {
      get(target, name) {
        if (name in target) return target[name];
        return () => {
          if (!shim.reported.has(name)) {
            shim.reported.add(name);
            shim.onUnsupported(String(name));
          }
          return ENOSYS;
        };
      },
    });
  }
}
