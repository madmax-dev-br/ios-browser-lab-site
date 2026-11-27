// The app's image and color assets for the SwiftUI module: the host side of the
// `image_info` and `color_info` imports of the `swiftui_host` module (see
// OpenSwiftUICore/View/Image/WASIImages.swift) and the bitmaps the painter draws
// (image-painter.mjs). The manifest is what tools/xcassets.mjs wrote from the app's
// *.xcassets folders.

export const mimeOf = (file) => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' })[file.split('.').pop().toLowerCase()];

const EMPTY = { version: 1, images: {}, colors: {}, unsupported: [] };

// Variants usable for the appearance: the dark ones when asked for dark and the image has
// any, else the others, else (only dark variants) the dark ones.
function pickVariants(image, dark) {
  const wanted = image.variants.filter((v) => v.dark === dark);
  if (wanted.length) return wanted;
  const other = image.variants.filter((v) => v.dark !== dark);
  return other.length ? other : image.variants;
}

// The variant for a device scale: the smallest scale that is at least `scale` (an
// sRGB one before a P3 one), else the largest.
export function chooseVariant(variants, scale) {
  const byGamut = (a, b) => (a.gamut === 'display-P3') - (b.gamut === 'display-P3');
  const sorted = [...variants].sort((a, b) => a.scale - b.scale || byGamut(a, b));
  return sorted.find((v) => v.scale >= scale) ?? sorted[sorted.length - 1];
}

export function createImageAssets(manifest = EMPTY) {
  const groups = []; // id -> { name, dark, image }
  const groupIds = new Map(); // `${dark}:${name}` -> id
  const bitmaps = new Map(); // file -> ImageBitmap

  const assets = {
    manifest,

    // What `image_info` answers: the group id and the variant chosen for `scale`, or null.
    imageInfo(name, scale, dark) {
      const image = manifest.images[name];
      if (!image) return null;
      const key = `${dark ? 1 : 0}:${name}`;
      let id = groupIds.get(key);
      if (id === undefined) {
        id = groups.length;
        groups.push({ name, dark, image });
        groupIds.set(key, id);
      }
      const variant = chooseVariant(pickVariants(image, dark), scale);
      const caps = variant.resizing?.capInsetsPixels;
      return {
        id,
        width: variant.width,
        height: variant.height,
        scale: variant.scale,
        template: image.template === 'template' ? 1 : image.template === 'original' ? 2 : 0,
        // Cap insets are in the pixels of the variant; the module wants points.
        insets: caps
          ? [caps.top / variant.scale, caps.leading / variant.scale, caps.bottom / variant.scale, caps.trailing / variant.scale]
          : [0, 0, 0, 0],
        resizing: variant.resizing ? (variant.resizing.mode === 'tile' ? 1 : 0) : -1,
      };
    },

    // What `color_info` answers: [r, g, b, a] (sRGB, 0...1) or null.
    colorInfo(name, dark) {
      const color = manifest.colors[name];
      if (!color) return null;
      return dark && color.dark ? color.dark : color.light;
    },

    // The variant of a group for a device pixel ratio, and its bitmap when decoded.
    variantFor(id, dpr) {
      const group = groups[id];
      if (!group) return null;
      return chooseVariant(pickVariants(group.image, group.dark), dpr);
    },
    bitmap(file) {
      return bitmaps.get(file) ?? null;
    },

    // Decodes every image file of the manifest. `readBytes(path)` -> Uint8Array for a file
    // path of the manifest (relative to the assets directory). Needs createImageBitmap.
    async decodeAll(readBytes, mimeOf) {
      const files = new Set();
      for (const image of Object.values(manifest.images)) for (const v of image.variants) files.add(v.file);
      await Promise.all([...files].map(async (file) => {
        const bytes = await readBytes(file);
        bitmaps.set(file, await createImageBitmap(new Blob([bytes], { type: mimeOf(file) })));
      }));
      return files.size;
    },
  };
  return assets;
}

// The `image_info` and `color_info` imports of the `swiftui_host` module.
export function imageHostImports(assets, getMemory) {
  const decoder = new TextDecoder();
  const str = (ptr, len) => decoder.decode(new Uint8Array(getMemory().buffer, ptr, len));
  const write = (out, values) => {
    const view = new DataView(getMemory().buffer, out, 8 * values.length);
    values.forEach((v, i) => view.setFloat64(8 * i, v, true));
  };
  return {
    image_info(namePtr, nameLen, scale, dark, out) {
      const info = assets.imageInfo(str(namePtr, nameLen), scale, dark !== 0);
      if (!info) return 0;
      write(out, [info.id, info.width, info.height, info.scale, info.template, ...info.insets, info.resizing]);
      return 1;
    },
    color_info(namePtr, nameLen, dark, out) {
      const rgba = assets.colorInfo(str(namePtr, nameLen), dark !== 0);
      if (!rgba) return 0;
      write(out, rgba);
      return 1;
    },
  };
}
