// A custom symbol of an app's asset catalog (an Xcode .symbolset, compiled by actool into a vector-glyph rendition, layout
// 1017): its outline for UIKit to size and draw itself (UIServices.m, UIImage symbol images). The rendition's raw data is
// a compiled SVG (the glyph's paths in the template's units, a group transform mapping them into a viewBox that is the
// glyph's bounds at the reference point size); its metrics record (TLV 1018) gives the reference point size, the
// baseline and cap height and the padding UIKit adds around the glyph (read from one synthetic symbol,
// tests/apps/uikit-symbolimage: the padding values are the ones the iOS reference's image sizes need, at every point size
// from 6 to 120: tests/expected/apps/uikit-symbolimage-top.log). The SVG's path data is flattened here into the painter's
// path commands (move, line, cubic, close; quadratic curves and arcs converted to cubics), in viewBox units.
//
// symbolGlyph(car, name, { weight, size }) -> { values: Float64Array, weight, size } | { why } | null (no symbol of that name):
//   values = [the weight and size it used (below), reference point size, baseline offset, cap height, unknown (0), padding left, top, right, bottom,
//             viewBox width, height, path count, then per path: rule (0 nonzero, 1 even-odd), value count, the commands
//             (0 x y move, 1 x y line, 3 c1x c1y c2x c2y x y cubic, 4 close)]
// The weight and size asked for (UIImageSymbolWeight 1...9, glyph size 1 small, 2 medium, 3 large) pick the rendition;
// a symbol without them answers its regular medium glyph (or the first it has), and the weight and size it used.

const WEIGHTS = { Ultralight: 1, Thin: 2, Light: 3, Regular: 4, Medium: 5, Semibold: 6, Bold: 7, Heavy: 8, Black: 9 };
const SIZES = { Small: 1, Medium: 2, Large: 3 };
const dec = new TextDecoder();

export function symbolGlyph(car, name, { weight = 4, size = 2 } = {}) {
  if (!car) return null;
  const all = car.renditions.filter((r) => r.name === name && r.type === 'vector-glyph');
  if (!all.length) return null;
  const w = (r) => WEIGHTS[r.traits?.glyphWeight] ?? 4, s = (r) => SIZES[r.traits?.glyphSize] ?? 2;
  const r = all.find((x) => w(x) === weight && s(x) === size) ?? all.find((x) => w(x) === 4 && s(x) === 2) ?? all[0];
  const tlv = r.csi.tlv?.find((t) => t.type === 1018);
  if (!tlv || tlv.data.length < 36) return { why: `the symbol "${name}" has no glyph metrics record of the known form (TLV 1018)` };
  const dv = new DataView(tlv.data.buffer, tlv.data.byteOffset, tlv.data.byteLength);
  const pointSize = dv.getUint32(4, true), f = (i) => dv.getFloat32(8 + 4 * i, true);
  const metrics = [pointSize, f(0), f(1), f(2), f(3), f(4), f(5), f(6)];
  let svg;
  try { svg = dec.decode(car.rawData(r)); } catch (e) { return { why: `the symbol "${name}"'s glyph could not be read (${e.message})` }; }
  const vb = /viewBox="([^"]+)"/.exec(svg);
  if (!vb) return { why: `the symbol "${name}"'s compiled SVG has no viewBox` };
  const [vx, vy, vw, vh] = vb[1].trim().split(/[\s,]+/).map(Number);
  const paths = [];
  let count = 0;
  try {
    for (const { d, m, rule } of svgPaths(svg)) {
      const ops = flatten(d, (x, y) => [m[0] * x + m[2] * y + m[4] - vx, m[1] * x + m[3] * y + m[5] - vy]);
      paths.push(rule === 'evenodd' ? 1 : 0, ops.length, ...ops); count++;
    }
  } catch (e) { return { why: `the symbol "${name}"'s glyph outline could not be read (${e.message})` }; }
  return { values: Float64Array.from([w(r), s(r), ...metrics, vw, vh, count, ...paths]), weight: w(r), size: s(r) };
}

// the <path> elements with the product of their own and their groups' transforms, and their fill rule
function svgPaths(svg) {
  const out = [], stack = [[1, 0, 0, 1, 0, 0]];
  const attr = (tag, a) => new RegExp(`\\b${a}="([^"]*)"`).exec(tag)?.[1];
  for (const m of svg.matchAll(/<(\/?)(g|path)\b([^>]*?)(\/?)>/g)) {
    const [, close, el, tag, selfClose] = m;
    if (el === 'g') {
      if (close) stack.pop();
      else if (!selfClose) stack.push(mul(stack.at(-1), parseTransform(attr(tag, 'transform'))));
      continue;
    }
    if (close) continue;
    const d = attr(tag, 'd');
    if (d) out.push({ d, m: mul(stack.at(-1), parseTransform(attr(tag, 'transform'))), rule: attr(tag, 'fill-rule') ?? (/fill-rule:\s*evenodd/.test(attr(tag, 'style') ?? '') ? 'evenodd' : 'nonzero') });
  }
  return out;
}
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
function parseTransform(t) {
  let m = [1, 0, 0, 1, 0, 0];
  if (!t) return m;
  for (const [, fn, args] of t.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = args.trim().split(/[\s,]+/).map(Number);
    if (fn === 'matrix') m = mul(m, v);
    else if (fn === 'translate') m = mul(m, [1, 0, 0, 1, v[0], v[1] ?? 0]);
    else if (fn === 'scale') m = mul(m, [v[0], 0, 0, v[1] ?? v[0], 0, 0]);
    else if (fn === 'rotate') { const a = (v[0] * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); m = mul(m, [1, 0, 0, 1, v[1] ?? 0, v[2] ?? 0]); m = mul(m, [c, s, -s, c, 0, 0]); m = mul(m, [1, 0, 0, 1, -(v[1] ?? 0), -(v[2] ?? 0)]); }
    else throw new Error(`transform ${fn}`);
  }
  return m;
}

// SVG path data -> the painter's commands, each point mapped by `pt`
function flatten(d, pt) {
  const toks = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const out = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, qx = 0, qy = 0, prev = '';
  const num = () => { if (i >= toks.length || /[a-zA-Z]/.test(toks[i])) throw new Error(`path data ends early at "${cmd}"`); return Number(toks[i++]); };
  const flag = () => {   // arc flags may be written without separators ("a7 7 0 0110 0")
    const t = toks[i]; if (t === undefined) throw new Error('path data ends early in an arc');
    if (t.length > 1 && (t[0] === '0' || t[0] === '1')) { toks[i] = t.slice(1); return Number(t[0]); }
    i++; return Number(t);
  };
  const move = (nx, ny) => { out.push(0, ...pt(nx, ny)); x = sx = nx; y = sy = ny; };
  const line = (nx, ny) => { out.push(1, ...pt(nx, ny)); x = nx; y = ny; };
  const cubic = (x1, y1, x2, y2, nx, ny) => { out.push(3, ...pt(x1, y1), ...pt(x2, y2), ...pt(nx, ny)); cx = x2; cy = y2; x = nx; y = ny; };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    else if (!cmd) throw new Error('path data does not start with a command');
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    switch (C) {
      case 'M': move(ox + num(), oy + num()); cmd = rel ? 'l' : 'L'; break;
      case 'L': line(ox + num(), oy + num()); break;
      case 'H': line(ox + num(), y); break;
      case 'V': line(x, oy + num()); break;
      case 'C': { const a = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()]; cubic(...a); break; }
      case 'S': {
        const [x1, y1] = 'CS'.includes(prev) ? [2 * x - cx, 2 * y - cy] : [x, y];
        const x2 = ox + num(), y2 = oy + num(), nx = ox + num(), ny = oy + num(); cubic(x1, y1, x2, y2, nx, ny); break;
      }
      case 'Q': case 'T': {
        let x1, y1;
        if (C === 'Q') { x1 = ox + num(); y1 = oy + num(); } else [x1, y1] = 'QT'.includes(prev) ? [2 * x - qx, 2 * y - qy] : [x, y];
        const nx = ox + num(), ny = oy + num();
        cubic(x + (2 / 3) * (x1 - x), y + (2 / 3) * (y1 - y), nx + (2 / 3) * (x1 - nx), ny + (2 / 3) * (y1 - ny), nx, ny);
        qx = x1; qy = y1; break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag(), nx = ox + num(), ny = oy + num();
        for (const c of arcToCubics(x, y, rx, ry, rot, large, sweep, nx, ny)) cubic(...c);
        x = nx; y = ny; break;
      }
      case 'Z': out.push(4); x = sx; y = sy; break;
      default: throw new Error(`path command ${cmd}`);
    }
    prev = C;
  }
  return out;
}

// an elliptical arc (SVG endpoint parameterization, SVG 1.1 appendix F.6) as cubic Béziers of at most a quarter turn each
function arcToCubics(x1, y1, rx, ry, rotDeg, large, sweep, x2, y2) {
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  const phi = (rotDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, xp = cos * dx + sin * dy, yp = -sin * dx + cos * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp, den = rx * rx * yp * yp + ry * ry * xp * xp;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (k * rx * yp) / ry, cyp = (-k * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), step = dt / n, out = [];
  const at = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const der = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const kk = (4 / 3) * Math.tan(step / 4);
  for (let j = 0, t = t1; j < n; j++, t += step) {
    const [ax, ay] = at(t), [bx, by] = j === n - 1 ? [x2, y2] : at(t + step), [dax, day] = der(t), [dbx, dby] = der(t + step);
    out.push([ax + kk * dax, ay + kk * day, bx - kk * dbx, by - kk * dby, bx, by]);
  }
  return out;
}
