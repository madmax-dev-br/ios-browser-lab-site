// Connects the iOS Browser Lab page to APK Lab Relay's `/simctl` WebSocket channel so `xcrun simctl` on the host can drive this virtual device.
// No DOM and no Node globals: testable directly in Node with a WebSocket constructor.
const KIND_IN = 1, KIND_OUT = 2;
const CHUNK_SIZE = 64 * 1024;
const RETRY_STEPS = [1000, 2000, 5000, 10000];

function encodeBinary(kind, id, bytes) {
  const out = new Uint8Array(5 + bytes.byteLength);
  const view = new DataView(out.buffer);
  out[0] = kind;
  view.setUint32(1, id >>> 0, false);
  out.set(bytes, 5);
  return out;
}

function concatBytes(chunks, total) {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

function toWsUrl(relayOrigin) {
  const url = new URL(relayOrigin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/simctl';
  url.search = '';
  url.hash = '';
  return url.href;
}

function makeUploadedFile(bytes, name) {
  if (typeof File === 'function') return new File([bytes], name, { type: 'application/octet-stream' });
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  blob.name = name;
  return blob;
}

export function createRelaySimctl({
  getDeviceInfo = () => ({ name: 'IOS-LAB', runtime: 'iOS 27.2' }),
  runCommand,
  onState = () => {},
  WebSocketCtor = globalThis.WebSocket,
  retrySteps = RETRY_STEPS,
} = {}) {
  let ws = null, origin = null, wanted = false, replaced = false, attempt = 0, retryTimer = null;
  let state = { state: 'disconnected', udid: null, name: null };
  const incoming = new Map();   // id -> { args, fileName, expected, received, chunks }

  const setState = next => { state = next; onState(state); };
  const clearRetry = () => { if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; } };

  async function execute(socket, id, args, fileBytes, fileName) {
    let result;
    try {
      const uploaded = fileBytes ? makeUploadedFile(fileBytes, fileName || 'app.zip') : null;
      result = await runCommand(args, uploaded);
    } catch (error) {
      result = { code: 1, stdout: '', stderr: `simctl: ${error?.message ?? error}` };
    }
    if (ws !== socket || socket.readyState !== 1) return;
    let outBytes = null, outName = null;
    if (result?.download?.blob) {
      const buf = await result.download.blob.arrayBuffer();
      outBytes = new Uint8Array(buf);
      outName = result.download.file || 'screen.png';
    }
    if (ws !== socket || socket.readyState !== 1) return;
    socket.send(JSON.stringify({
      t: 'result',
      id,
      code: Number.isInteger(result?.code) ? result.code : 0,
      stdout: String(result?.stdout ?? ''),
      stderr: String(result?.stderr ?? ''),
      ...(outBytes ? { file: { name: outName, size: outBytes.byteLength } } : {}),
    }));
    if (outBytes?.byteLength) {
      for (let at = 0; at < outBytes.byteLength; at += CHUNK_SIZE) {
        if (ws !== socket || socket.readyState !== 1) return;
        socket.send(encodeBinary(KIND_OUT, id, outBytes.subarray(at, Math.min(at + CHUNK_SIZE, outBytes.byteLength))));
      }
    }
  }

  function openSocket() {
    if (!wanted || replaced || !origin || typeof WebSocketCtor !== 'function') return;
    clearRetry();
    const socket = new WebSocketCtor(toWsUrl(origin));
    socket.binaryType = 'arraybuffer';
    ws = socket;

    socket.addEventListener('open', () => {
      if (ws !== socket) return;
      attempt = 0;
      socket.send(JSON.stringify({ t: 'hello', v: 1, device: getDeviceInfo() }));
    });

    socket.addEventListener('message', async event => {
      if (ws !== socket) return;
      if (typeof event.data === 'string') {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg?.t === 'ready') {
          setState({ state: 'connected', udid: msg.udid || null, name: msg.name || 'IOS-LAB' });
        } else if (msg?.t === 'replaced') {
          replaced = true;
          wanted = false;
          setState({ state: 'replaced', udid: null, name: state.name });
        } else if (msg?.t === 'exec') {
          const id = msg.id;
          const args = Array.isArray(msg.args) ? msg.args.map(String) : [];
          if (msg.file && Number(msg.file.size) > 0) {
            incoming.set(id, { args, fileName: String(msg.file.name || 'app.zip'), expected: Number(msg.file.size), received: 0, chunks: [] });
          } else {
            execute(socket, id, args, null, null);
          }
        }
        return;
      }
      const raw = event.data instanceof ArrayBuffer
        ? new Uint8Array(event.data)
        : event.data instanceof Uint8Array
          ? event.data
          : typeof event.data?.arrayBuffer === 'function'
            ? new Uint8Array(await event.data.arrayBuffer())
            : null;
      if (!raw || raw.byteLength < 5) return;
      const kind = raw[0];
      const id = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(1, false);
      if (kind !== KIND_IN) return;
      const pending = incoming.get(id);
      if (!pending) return;
      const payload = raw.subarray(5);
      pending.chunks.push(payload);
      pending.received += payload.byteLength;
      if (pending.received >= pending.expected) {
        incoming.delete(id);
        execute(socket, id, pending.args, concatBytes(pending.chunks, pending.received), pending.fileName);
      }
    });

    socket.addEventListener('error', () => {});
    socket.addEventListener('close', () => {
      if (ws !== socket) return;
      ws = null;
      incoming.clear();
      if (replaced) return;
      setState({ state: 'disconnected', udid: null, name: null });
      if (!wanted) return;
      const delay = retrySteps[Math.min(attempt++, retrySteps.length - 1)];
      retryTimer = setTimeout(() => { retryTimer = null; openSocket(); }, delay);
    });
  }

  return {
    connect(relayOrigin) {
      if (!relayOrigin) return;
      if (origin === relayOrigin && wanted && !replaced && ws) return;
      this.disconnect();
      origin = relayOrigin;
      wanted = true;
      replaced = false;
      attempt = 0;
      openSocket();
    },
    disconnect() {
      wanted = false;
      clearRetry();
      incoming.clear();
      const socket = ws;
      ws = null;
      if (socket) { try { socket.close(); } catch { /* ignore */ } }
      if (state.state !== 'disconnected') setState({ state: 'disconnected', udid: null, name: null });
    },
    status: () => state,
  };
}
