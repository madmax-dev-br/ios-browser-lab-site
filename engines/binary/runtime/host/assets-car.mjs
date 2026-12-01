// The app's compiled asset catalog (the bundle's Assets.car, as actool wrote it) as the host's image and color provider:
// the `images` option of swiftuiHost (swiftui-host.mjs), answering `swiftui_host_image_info` / `swiftui_host_color_info`
// with the same numbers the wasm route's image-assets.mjs gives from the source *.xcassets, but from the binary catalog
// through the assetscar front's reader (../../assetscar/reader/car.mjs), with its rendition selection (select.mjs: idiom
// phone, the device scale, light/dark appearance, display gamut P3 as on every current iPhone).
//   image(name, scale, dark) -> [id, pixel width, pixel height, scale, template (0 none, 1 template, 2 original),
//                                cap insets top, leading, bottom, trailing (points), resizing (-1 none, 0 stretch, 1 tile)] | null
//   color(name, dark) -> [r, g, b, a] (sRGB, 0...1) | null
//   data(name) -> { bytes (Uint8Array, byte-identical to the data set's file), uti } | null   (NSDataAsset)
//   bitmap(id, dpr) -> { width, height, rgba (straight alpha) } | null   (for a painter)
//   encoded(id) -> { bytes, type: 'jpeg' } | null   (a JPEG rendition's file, for a decoder on the app's side)
//   why(name, scale, dark) -> the reason image() answers null or the bitmap fails, by name | null
// Group ids are assigned in the order of first request per (appearance, scale, name), as image-assets.mjs does per (appearance, name).
// A colour stored in another colour space than sRGB, or a rendition the reader cannot decode, is reported through
// `report` (never converted silently).
import { openCar } from '../assetscar/reader/car.mjs?b=c70815121b69b3a52dc2ea1e56e006830eea421a';

const TEMPLATE = { template: 1, original: 2 };

// what the catalog stores for a rendition, for a reason that names a gap by its format: layout (code and name), pixel
// format, payload and compression (an internal link names its atlas's), size, scale, flags, the source file's name
export function renditionDetails(car, r) {
  const c = r.csi, p = c.payload, tag = p.length >= 4 ? String.fromCharCode(p[3], p[2], p[1], p[0]) : '';
  const parts = [`layout ${c.layout} ${c.layoutName}`, `pixel format '${c.pixelFormat}'`, `payload '${tag || 'none'}'`];
  if (r.link) { const a = car.linkTarget(r.link, r); parts.push(`internal link to ${a ? `${a.csi.name} (${a.compression ?? 'unknown compression'})` : 'a missing atlas'}`); }
  else if (r.compression) parts.push(`compression ${r.compression}`);
  if (r.vectorFormat) parts.push(`vector source ${r.vectorFormat}`);
  if (c.width || c.height) parts.push(`${c.width}x${c.height} px`);
  parts.push(`scale ${r.scale}`, `flags 0x${c.flags.toString(16)}`);
  if (c.name) parts.push(`file "${c.name}"`);
  return parts.join(', ');
}

export function createCarAssets(bytes, { report = () => {}, gamut = 'P3' } = {}) {
  const car = openCar(bytes);
  const groups = [], ids = new Map();
  const select = (name, scale, dark) => car.select(name, { idiom: 'phone', scale: Math.round(scale) || 3, appearance: dark ? 'dark' : 'light', gamut });
  return {
    car,
    image(name, scale, dark) {
      const r = select(name, scale, dark);
      if (!r || r.type !== 'image') return null;
      const key = `${dark ? 1 : 0}:${Math.round(scale) || 3}:${name}`;   // a rendition per appearance and scale (a trait collection may ask for another scale than the screen's)
      let id = ids.get(key);
      if (id === undefined) { id = groups.length; groups.push({ name, dark, rendition: r }); ids.set(key, id); }
      const s = r.scale || 1, caps = r.slicing?.capInsets;
      return [id, r.width, r.height, s, TEMPLATE[r.templateRenderingIntent] ?? 0,
        ...(caps ? [caps.top / s, caps.left / s, caps.bottom / s, caps.right / s] : [0, 0, 0, 0]),
        r.slicing ? (r.slicing.center === 'tile' ? 1 : 0) : -1];
    },
    color(name, dark) {
      const r = select(name, 3, dark);
      if (!r || r.type !== 'color') return null;
      const c = r.color;
      if (c.colorSpace !== 'srgb' && c.colorSpace !== 'extended srgb') report(`color "${name}": colour space ${c.colorSpace} is not converted (components used as sRGB)`);
      if (c.components.length === 2) return [c.components[0], c.components[0], c.components[0], c.components[1]];
      return c.components.slice(0, 4);
    },
    data(name) {
      const r = select(name, 3, false);
      if (!r || r.type !== 'data') return null;
      return { bytes: car.rawData(r), uti: r.uti ?? '' };
    },
    // why image(name, scale, dark) answered null, or why bitmap() of its id did: a sentence naming the cause (for the
    // run's report of lookups that answered nil); null when the image is there and decodes
    why(name, scale, dark) {
      const facet = car.facets.get(name);
      if (!facet) {
        const other = [...car.facets.keys()].find((k) => k.toLowerCase() === String(name).toLowerCase());
        return other ? `no asset named "${name}" in this catalog (it has "${other}": names are case-sensitive)` : `no asset named "${name}" in this catalog`;
      }
      const r = select(name, scale, dark);
      if (!r) return `the asset "${name}" has no rendition for this device (idiom phone, scale ${Math.round(scale) || 3}, ${dark ? 'dark' : 'light'} appearance)`;
      if (r.type === 'color') return `"${name}" is a color set, not an image`;
      if (r.type === 'data') return `"${name}" is a data set, not an image`;
      if (r.type !== 'image') return `"${name}" found, but its rendition kind ${r.type} is not an image the lab reads (${renditionDetails(car, r)})`;
      if (r.compression === 'jpeg') return null;   // decoded by the app's side (encoded())
      try { car.decodeImage(r); return null; } catch (e) { return `"${name}" found, but its rendition could not be decoded (${e.message}; ${renditionDetails(car, r)})`; }
    },
    // the encoded file of a JPEG rendition (the lab's ImageIO decodes it on the app's side): { bytes, type } | null
    encoded(id) {
      const g = groups[id]; if (!g || g.rendition.compression !== 'jpeg') return null;
      return { bytes: car.rawData(g.rendition), type: g.rendition.compression };
    },
    bitmap(id) {
      const g = groups[id]; if (!g) return null;
      try { const d = car.decodeImage(g.rendition); return { width: d.width, height: d.height, rgba: d.straightRGBA() }; }
      catch (e) { report(`image "${g.name}": ${e.message} (${renditionDetails(car, g.rendition)})`); return null; }
    },
  };
}
