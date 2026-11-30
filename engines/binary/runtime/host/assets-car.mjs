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
// Group ids are assigned in the order of first request per (appearance, name), as image-assets.mjs does.
// A colour stored in another colour space than sRGB, or a rendition the reader cannot decode, is reported through
// `report` (never converted silently).
import { openCar } from '../assetscar/reader/car.mjs?b=6dbd8bd7b6e7752263eac9567db325bae9aeb469';

const TEMPLATE = { template: 1, original: 2 };

export function createCarAssets(bytes, { report = () => {}, gamut = 'P3' } = {}) {
  const car = openCar(bytes);
  const groups = [], ids = new Map();
  const select = (name, scale, dark) => car.select(name, { idiom: 'phone', scale: Math.round(scale) || 3, appearance: dark ? 'dark' : 'light', gamut });
  return {
    car,
    image(name, scale, dark) {
      const r = select(name, scale, dark);
      if (!r || r.type !== 'image') return null;
      const key = `${dark ? 1 : 0}:${name}`;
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
    bitmap(id) {
      const g = groups[id]; if (!g) return null;
      try { const d = car.decodeImage(g.rendition); return { width: d.width, height: d.height, rgba: d.straightRGBA() }; }
      catch (e) { report(`image "${g.name}": ${e.message}`); return null; }
    },
  };
}
