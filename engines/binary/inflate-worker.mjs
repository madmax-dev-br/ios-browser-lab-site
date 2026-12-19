// An inflate Worker of the engine Worker (inflate-pool.mjs): expands one deflated entry of the app's archive with the browser's deflate (DecompressionStream), reading
// the compressed bytes straight from the archive's File (or from a copy posted with the job), checks it against the entry's CRC-32 and size, and hands the bytes
// back by transfer. The same check as archive-files.mjs ensure() makes on the engine thread, so the bytes are the same.
//   engine -> inflate  { id, source: Blob | Uint8Array, start, length, size, crc, name }
//   inflate -> engine  { id, ok: true, bytes } | { id, ok: false, error }
import { crc32 } from '../../lib/zip-entry.js?b=6becab7bec9eea4332cffdbe33201ec3cad6c211';

self.onmessage = async ({ data }) => {
  const { id, op, source, start, length, size, crc, name } = data ?? {};
  try {
    if (op === 'storedChunk') {
      const buf = await source.slice(start, start + length).arrayBuffer();
      const bytes = new Uint8Array(buf);
      const chunkCrc = crc32(bytes);
      postMessage({ id, ok: true, bytes, crc: chunkCrc }, [bytes.buffer]);
      return;
    }
    const stream = (source instanceof Blob ? source.slice(start, start + length) : new Blob([source])).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader(), out = new Uint8Array(size); let at = 0;
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      if (at + value.length > size) { await reader.cancel(); throw new Error(`ZIP expansion exceeds declared size/limit: ${name}`); }
      out.set(value, at); at += value.length;
    }
    if (at !== size || crc32(out) !== crc) throw new Error(`the archive entry ${name} does not match its CRC-32`);
    postMessage({ id, ok: true, bytes: out }, [out.buffer]);
  } catch (error) { postMessage({ id, ok: false, error: String(error?.message ?? error) }); }
};
