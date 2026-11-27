// Paints the op stream of one SwiftUI frame (see _WebCanvasHost.render and
// OpenSwiftUICore/Render/DisplayList/WebCanvasOpWalker.swift) on a 2D canvas.
// Coordinates are points; `scale` is device pixels per point. This is the only module of
// the boundary that touches a canvas.
//
// Ops, in paint order:
//   save | restore                           ctx.save() / ctx.restore()
//   clip   {d, rule?}                        absolute-coordinate path, ctx.clip(rule)
//   layer  {alpha, blend?, filters?, shadow?, mask?, maskInverse?} ... endLayer
//                                            an offscreen composite: what is painted between
//                                            layer and endLayer is drawn on its own canvas, then
//                                            filtered (innermost first), shadowed, blended and
//                                            drawn with `alpha`. With `mask` the ops after
//                                            {kind:'mask'} paint the mask (its alpha).
//   leaves image | symbolPlaceholder (image-painter.mjs) | rect | ellipse | roundedRect (x y w h [scale] [transform] [d]) | path {d} |
//          stroke {d, stroke:{w cap join miter dash phase}} | text
//          paint: rgba [r g b a] (sRGB 0...1) or paint {t: linear | radial | elliptical | conic}
//          optional: transform [a b c d e f], rule 'evenodd', blend (CGBlendMode raw)
//   path data d: 0 x y | 1 x y | 2 cx cy x y | 3 c1x c1y c2x c2y x y | 4 (move line quad cubic close)
// What the painter cannot paint is returned by name (and the walker lists its own in
// frame.unsupported).
import { fontCSS } from './text-metrics.mjs';
import { paintImageCommand } from './image-painter.mjs';

const clamp8 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
const css = ([r, g, b, a]) => `rgba(${clamp8(r)}, ${clamp8(g)}, ${clamp8(b)}, ${Math.min(1, Math.max(0, a))})`;

// CGBlendMode raw value -> globalCompositeOperation (OpenCoreGraphics CGBlendMode.swift).
// null: no canvas equivalent.
export const BLEND = [
  'source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'soft-light', 'hard-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
  'clear', 'copy', 'source-in', 'source-out', 'source-atop', 'destination-over', 'destination-in',
  'destination-out', 'destination-atop', 'xor', null /* plusDarker */, 'lighter',
];

function blendOp(raw, skipped) {
  if (!raw) return 'source-over';
  const op = BLEND[raw];
  if (op === undefined || op === null) {
    skipped.push(`blend mode ${raw}`);
    return 'source-over';
  }
  return op; // 'clear' is handled by the caller (destination-out with an opaque source is not what CG does for layers)
}

function trace(ctx, d) {
  ctx.beginPath();
  for (let i = 0; i < d.length; ) {
    switch (d[i]) {
      case 0: ctx.moveTo(d[i + 1], d[i + 2]); i += 3; break;
      case 1: ctx.lineTo(d[i + 1], d[i + 2]); i += 3; break;
      case 2: ctx.quadraticCurveTo(d[i + 1], d[i + 2], d[i + 3], d[i + 4]); i += 5; break;
      case 3: ctx.bezierCurveTo(d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5], d[i + 6]); i += 7; break;
      case 4: ctx.closePath(); i += 1; break;
      default: throw new Error(`bad path op ${d[i]} at ${i}`);
    }
  }
}

function pathFor(ctx, c) {
  if (c.d) {
    trace(ctx, c.d);
    return true;
  }
  ctx.beginPath();
  switch (c.kind) {
    case 'rect':
      ctx.rect(c.x, c.y, c.w, c.h);
      return true;
    case 'ellipse':
      ctx.ellipse(c.x + c.w / 2, c.y + c.h / 2, c.w / 2, c.h / 2, 0, 0, 2 * Math.PI);
      return true;
    case 'roundedRect': {
      const r = Math.min(c.rx, c.ry, c.w / 2, c.h / 2);
      ctx.roundRect(c.x, c.y, c.w, c.h, r);
      return true;
    }
    default:
      return false;
  }
}

function addStops(g, stops) {
  for (const [loc, r, gr, b, a] of stops) g.addColorStop(Math.min(1, Math.max(0, loc)), css([r, gr, b, a]));
  return g;
}

// A fill / stroke style for the command. Returns { style } or { elliptical } (a gradient that
// canvas can only draw through a transform, see fillElliptical).
function styleFor(ctx, c) {
  const p = c.paint;
  if (!p) return { style: css(c.rgba) };
  switch (p.t) {
    case 'linear':
      return { style: addStops(ctx.createLinearGradient(p.p0[0], p.p0[1], p.p1[0], p.p1[1]), p.stops) };
    case 'radial':
      return { style: addStops(ctx.createRadialGradient(p.c[0], p.c[1], p.r0, p.c[0], p.c[1], p.r1), p.stops) };
    case 'conic':
      return { style: addStops(ctx.createConicGradient(p.angle, p.c[0], p.c[1]), p.stops) };
    case 'elliptical':
      return { elliptical: p };
    default:
      throw new Error(`unknown paint ${p.t}`);
  }
}

// The unit-circle gradient stretched to w x h around the center: clip to the shape, then
// fill a large rectangle under translate + scale.
function fillElliptical(ctx, c, p) {
  ctx.save();
  ctx.clip(c.rule === 'evenodd' ? 'evenodd' : 'nonzero');
  ctx.translate(p.c[0], p.c[1]);
  ctx.scale(p.w, p.h);
  ctx.fillStyle = addStops(ctx.createRadialGradient(0, 0, p.r0, 0, 0, p.r1), p.stops);
  ctx.fillRect(-1e4, -1e4, 2e4, 2e4);
  ctx.restore();
}

// Device pixels per point of the frame being painted (image variants are chosen by it).
let deviceScale = 1;

function drawLeaf(ctx, c, skipped) {
  ctx.save();
  if (c.transform) ctx.transform(...c.transform);
  if (c.blend) ctx.globalCompositeOperation = blendOp(c.blend, skipped);
  if (c.kind === 'text') {
    ctx.fillStyle = css(c.rgba);
    ctx.font = fontCSS(c.font);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(c.text, c.x, c.y);
  } else if (c.kind === 'image' || c.kind === 'symbolPlaceholder') {
    // Inside the walker's state (clips, layers, opacity, blend) like any other leaf.
    const why = paintImageCommand(ctx, c, deviceScale);
    if (why) skipped.push(why);
  } else if (c.kind === 'stroke') {
    const s = c.stroke;
    const style = styleFor(ctx, c);
    if (style.elliptical) {
      skipped.push('stroke with an elliptical gradient');
    } else {
      trace(ctx, c.d);
      ctx.strokeStyle = style.style;
      ctx.lineWidth = s.w;
      ctx.lineCap = ['butt', 'round', 'square'][s.cap] ?? 'butt';
      ctx.lineJoin = ['miter', 'round', 'bevel'][s.join] ?? 'miter';
      ctx.miterLimit = s.miter;
      // CG repeats an odd dash pattern as canvas does.
      ctx.setLineDash(s.dash);
      ctx.lineDashOffset = s.phase;
      ctx.stroke();
    }
  } else if (pathFor(ctx, c)) {
    const style = styleFor(ctx, c);
    if (style.elliptical) fillElliptical(ctx, c, style.elliptical);
    else {
      ctx.fillStyle = style.style;
      ctx.fill(c.rule === 'evenodd' ? 'evenodd' : 'nonzero');
    }
  } else skipped.push(c.kind);
  ctx.restore();
}

// y = M * [r g b a 1] on non-premultiplied 0...1 components, in place.
function applyMatrix(ctx, m) {
  const { width, height } = ctx.canvas;
  const img = ctx.getImageData(0, 0, width, height);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255, a = px[i + 3] / 255;
    if (a === 0 && m[19] === 0 && m[15] === 0 && m[16] === 0 && m[17] === 0 && m[18] === 0) continue;
    px[i] = clamp8(m[0] * r + m[1] * g + m[2] * b + m[3] * a + m[4]);
    px[i + 1] = clamp8(m[5] * r + m[6] * g + m[7] * b + m[8] * a + m[9]);
    px[i + 2] = clamp8(m[10] * r + m[11] * g + m[12] * b + m[13] * a + m[14]);
    px[i + 3] = clamp8(m[15] * r + m[16] * g + m[17] * b + m[18] * a + m[19]);
  }
  ctx.putImageData(img, 0, 0);
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Offscreen canvases are reused between layers and frames.
const pool = [];
function takeLayerCanvas(w, h) {
  const i = pool.findIndex((c) => c.width === w && c.height === h);
  const canvas = i >= 0 ? pool.splice(i, 1)[0] : makeCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  return { canvas, ctx };
}
const giveBack = (canvas) => { if (pool.length < 8) pool.push(canvas); };

// A layer with nothing to apply and no blend inside it is the same as painting its content
// in place (SwiftUI's compositingGroup only matters for opacity, filters, shadow, blend).
function trivialLayers(ops) {
  const trivial = new Map();
  const stack = [];
  ops.forEach((c, i) => {
    if (c.kind === 'layer') {
      const plain = c.alpha === 1 && !c.blend && !c.filters && !c.shadow && !c.mask;
      stack.push({ i, plain, blendInside: false });
    } else if (c.kind === 'endLayer') {
      const top = stack.pop();
      trivial.set(top.i, top.plain && !top.blendInside);
      if (top.blendInside && stack.length) stack[stack.length - 1].blendInside = true;
    } else if (c.blend && stack.length) {
      stack[stack.length - 1].blendInside = true;
    }
  });
  return trivial;
}

export function paint(ctx, frame, scale = 1) {
  const skipped = [];
  deviceScale = scale;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const trivial = trivialLayers(frame.commands);
  const layers = []; // { parent, canvas, ctx, cmd, mask: {canvas, ctx}|null, noop }
  let cur = ctx;

  frame.commands.forEach((c, index) => {
    switch (c.kind) {
      case 'save':
        cur.save();
        break;
      case 'restore':
        cur.restore();
        break;
      case 'clip':
        trace(cur, c.d);
        cur.clip(c.rule === 'evenodd' ? 'evenodd' : 'nonzero');
        break;
      case 'layer': {
        if (trivial.get(index)) {
          layers.push({ noop: true });
          break;
        }
        const { canvas, ctx: lctx } = takeLayerCanvas(W, H);
        lctx.setTransform(scale, 0, 0, scale, 0, 0);
        layers.push({ parent: cur, canvas, ctx: lctx, cmd: c, mask: null });
        cur = lctx;
        break;
      }
      case 'mask': {
        const layer = layers[layers.length - 1];
        const { canvas, ctx: mctx } = takeLayerCanvas(W, H);
        mctx.setTransform(scale, 0, 0, scale, 0, 0);
        layer.mask = { canvas, ctx: mctx };
        cur = mctx;
        break;
      }
      case 'endLayer': {
        const layer = layers.pop();
        if (layer.noop) break;
        const c0 = layer.cmd;
        if (layer.mask) {
          layer.ctx.save();
          layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
          layer.ctx.globalCompositeOperation = c0.maskInverse ? 'destination-out' : 'destination-in';
          layer.ctx.drawImage(layer.mask.canvas, 0, 0);
          layer.ctx.restore();
          giveBack(layer.mask.canvas);
        }
        cur = layer.parent;
        let src = layer.canvas;
        let temp = null;
        for (const f of c0.filters ?? []) {
          if (f.f === 'matrix') {
            const sctx = src.getContext('2d');
            applyMatrix(sctx, f.m);
          } else if (f.f === 'blur') {
            if (!('filter' in cur)) {
              skipped.push('blur (ctx.filter is not available)');
              continue;
            }
            if (f.opaque) skipped.push('blur with normalized (opaque) edges');
            const t = takeLayerCanvas(W, H);
            t.ctx.filter = `blur(${f.r * scale}px)`;
            t.ctx.drawImage(src, 0, 0);
            t.ctx.filter = 'none';
            if (temp) giveBack(temp);
            temp = t.canvas;
            src = t.canvas;
          }
        }
        cur.save();
        cur.setTransform(1, 0, 0, 1, 0, 0);
        cur.globalAlpha = c0.alpha;
        cur.globalCompositeOperation = blendOp(c0.blend, skipped);
        if (c0.shadow) {
          const s = c0.shadow;
          // Canvas shadows are in device pixels and unaffected by the transform; shadowBlur is
          // twice the Gaussian sigma. SwiftUI's radius is taken as the sigma (inferred from
          // ResolvedShadowStyle.insets = radius * -2.8).
          cur.shadowColor = css(s.rgba);
          cur.shadowBlur = 2 * s.r * scale;
          cur.shadowOffsetX = s.dx * scale;
          cur.shadowOffsetY = s.dy * scale;
        }
        cur.drawImage(src, 0, 0);
        cur.restore();
        if (temp) giveBack(temp);
        giveBack(layer.canvas);
        break;
      }
      default:
        drawLeaf(cur, c, skipped);
    }
  });
  if (layers.length || cur !== ctx) skipped.push('unbalanced layer ops');
  ctx.restore();
  return skipped;
}
