// The app's own icon, read from its bundle for the lab's home screen: the asset Info.plist names (CFBundleIcons › CFBundlePrimaryIcon › CFBundleIconName) in
// Assets.car, through the lab's asset catalog reader; else the loose icon files it names (CFBundleIconFiles, CFBundleIcons's CFBundleIconFiles, or AppIcon*.png at
// the top of the bundle), a plain PNG or Xcode's iPhone-optimized PNG (the CgBI form: BGRA, premultiplied, raw DEFLATE), decoded here. Returns a PNG Blob or null
// (the home screen then draws the lab's placeholder). Never an Apple icon or artwork: only what the app ships.
import { parsePlist } from './plist.mjs?b=ffb29e43423702d0e4ea809686cef217b2cfb0b6';
import { inflateRaw } from '../lib/inflate.js?b=ffb29e43423702d0e4ea809686cef217b2cfb0b6';

const SIZE = 180;   // the bitmap kept: 60 pt at 3x

async function toPng(source, width, height) {
  const canvas = new OffscreenCanvas(SIZE, SIZE), ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(source, 0, 0, width, height, 0, 0, SIZE, SIZE);
  return canvas.convertToBlob({ type: 'image/png' });
}
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

/** Xcode's CgBI PNG (8-bit RGBA, non-interlaced) -> ImageData, or null when it is not one. */
export function decodeCgBI(bytes) {
  if (bytes.length < 20 || u32(bytes, 12) !== 0x43674249) return null;   // 'CgBI' right after the signature
  let o = 8, width = 0, height = 0, depth = 0, color = 0, interlace = 0; const idat = [];
  while (o + 8 <= bytes.length) {
    const len = u32(bytes, o), type = String.fromCharCode(...bytes.subarray(o + 4, o + 8)), data = bytes.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { width = u32(data, 0); height = u32(data, 4); depth = data[8]; color = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (depth !== 8 || color !== 6 || interlace || !width || !height || width > 4096 || height > 4096) return null;
  const all = new Uint8Array(idat.reduce((a, d) => a + d.length, 0)); { let at = 0; for (const d of idat) { all.set(d, at); at += d.length; } }
  const stride = width * 4, raw = inflateRaw(all, (stride + 1) * height), out = new Uint8ClampedArray(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), at = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[at + x - 4] : 0, b = y ? out[at - stride + x] : 0, c = x >= 4 && y ? out[at - stride + x - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      out[at + x] = (line[x] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : (pa <= pb && pa <= pc ? a : pb <= pc ? b : c))) & 255;
    }
  }
  for (let i = 0; i < out.length; i += 4) {   // BGRA premultiplied -> RGBA straight
    const bl = out[i], g = out[i + 1], r = out[i + 2], al = out[i + 3];
    out[i] = al ? Math.min(255, Math.round(r * 255 / al)) : 0; out[i + 1] = al ? Math.min(255, Math.round(g * 255 / al)) : 0; out[i + 2] = al ? Math.min(255, Math.round(bl * 255 / al)) : 0;
  }
  return new ImageData(out, width, height);
}

async function decodePng(bytes) {
  const cgbi = decodeCgBI(bytes);
  if (cgbi) { const c = new OffscreenCanvas(cgbi.width, cgbi.height); c.getContext('2d').putImageData(cgbi, 0, 0); return { source: c, width: cgbi.width, height: cgbi.height }; }
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  return { source: bitmap, width: bitmap.width, height: bitmap.height };
}

/** The icon's names in Info.plist: { assetName, files: [base names] }. */
export function iconNames(plist) {
  const primary = plist?.CFBundleIcons?.CFBundlePrimaryIcon;
  const files = [...(primary?.CFBundleIconFiles ?? []), ...(plist?.CFBundleIconFiles ?? []), ...(plist?.CFBundleIconFile ? [plist.CFBundleIconFile] : [])].filter((n) => typeof n === 'string');
  return { assetName: typeof primary?.CFBundleIconName === 'string' ? primary.CFBundleIconName : null, files };
}

/** `bundle` (ios/bundle.mjs). Returns { blob, from } or null. */
export async function readAppIcon(bundle) {
  if (typeof OffscreenCanvas !== 'function') return null;
  let plist = null; try { plist = parsePlist(await bundle.read('Info.plist')); } catch { return null; }
  const { assetName, files } = iconNames(plist);
  if (assetName && bundle.has('Assets.car')) {
    try {
      const { createCarAssets } = await import('../engines/binary/runtime/host/assets-car.mjs?b=ffb29e43423702d0e4ea809686cef217b2cfb0b6');
      const car = createCarAssets(await bundle.read('Assets.car')), hit = car.image(assetName, 3, false), bm = hit && car.bitmap(hit[0]);
      if (bm) { const c = new OffscreenCanvas(bm.width, bm.height); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(bm.rgba.buffer, bm.rgba.byteOffset, bm.rgba.byteLength), bm.width, bm.height), 0, 0); return { blob: await toPng(c, bm.width, bm.height), from: `Assets.car ${assetName}` }; }
    } catch { /* the catalog has no readable bitmap for it: the loose files are tried */ }
  }
  const top = bundle.list ? bundle.list('').filter((e) => !e.dir).map((e) => e.name) : [];
  const candidates = [];
  for (const base of files) { const stem = base.replace(/\.png$/i, ''); for (const suffix of ['@3x.png', '@2x.png', '.png', '@3x~iphone.png', '@2x~iphone.png']) candidates.push(stem + suffix); }
  for (const name of top) if (/^AppIcon.*\.png$/i.test(name)) candidates.push(name);
  for (const path of candidates) {
    if (!bundle.has(path)) continue;
    try { const d = await decodePng(await bundle.read(path)); return { blob: await toPng(d.source, d.width, d.height), from: path }; } catch { /* not decodable: the next one */ }
  }
  return null;
}
