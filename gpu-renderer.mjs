// The experimental GPU renderer (Controls › Execution › Rendering: "GPU (WebGPU, experimental)", off by default).
//
// What runs where. A frame is the op stream canvas-painter.mjs paints (save / restore / clip, layer ... endLayer with alpha, blend, filters,
// shadow and mask, and the leaves: shapes, paths, strokes, text, gradients, images, bitmaps). This renderer splits it into a tree of surfaces
// (the frame, each non-trivial layer, each layer's mask) and runs of leaves between the layers:
//   - every run of leaves is rasterized by the SAME 2D canvas code (canvas-painter.mjs paint(), on an OffscreenCanvas, with the clip state the run
//     starts in replayed first), so text, paths, gradients, images and anti-aliasing come from the one 2D rasterizer both paths share;
//   - the GPU (WebGPU) does what happens between layers: compositing the runs and layers in order, layer opacity, all of canvas-painter's blend
//     modes, the parent's clip at composite time (a coverage texture), masks (normal and inverse), Gaussian blur filters (a compute pass over the
//     content's bounds) and drop shadows (drawn first with the layer's opacity, blend mode and clip, then the layer, as the canvas does);
//   - a run that appears unchanged in consecutive frames is kept as a texture and not rasterized again (keyed by its ops, the frame size and
//     a resource generation that changes when bitmaps, images or fonts change).
// What the GPU does not do is drawn by the 2D path and counted by name in the stats (never silent): a layer with a color-matrix filter, a layer
// with a leaf blend mode inside it, or a blur filter wider than MAX_GPU_FILTER_SIGMA (the browser's own blur approximates wide Gaussians by
// downsampling; an exact Gaussian would differ from the CPU path) is rasterized whole by the 2D code and then composited on the GPU; a frame with
// a leaf blend mode at its top level is drawn whole by the 2D path.
// The result is presented by drawing the WebGPU canvas's image into the page's 2D device canvas, so Photo, Record and every reader of the
// device canvas see the same pixels on both paths. tests/gpu-render.test.mjs compares both paths pixel by pixel on the example apps' frames.
import { paint } from './engines/source-dev/host/canvas-painter.mjs?b=014f062660368b907900c64b39ccb091893c488c';

/** Blur filters at most this wide (standard deviation in device pixels) are blurred on the GPU; wider ones by the 2D path (see above). Measured in Chrome
 *  (Metal): the canvas's filter blur matches an exact Gaussian to within 1/255 up to sigma 10 and is 3/255 off at sigma 20 (it downsamples); at sigma 12 the
 *  GPU's result has 3 pixels over 2/255 on a test frame (tests/gpu-render.test.mjs, "blur 4 pt"). Shadows are a Gaussian of any width in Chrome: always on the GPU. */
export const MAX_GPU_FILTER_SIGMA = 12;
const CACHE_BYTES = 256 * 1048576;

const WGSL = /* wgsl */`
struct U { color: vec4f, alpha: f32, mode: u32, useCov: u32, inverse: u32, sigma: f32, radius: i32, dirx: i32, diry: i32, offx: f32, offy: f32, p0: f32, p1: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var ta: texture_2d<f32>;
@group(0) @binding(2) var tb: texture_2d<f32>;
@group(0) @binding(3) var tc: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
fn ld(t: texture_2d<f32>, p: vec2i) -> vec4f {
  let s = vec2i(textureDimensions(t));
  if (p.x < 0 || p.y < 0 || p.x >= s.x || p.y >= s.y) { return vec4f(0.0); }
  return textureLoad(t, p, 0);
}
fn cov(p: vec2i) -> f32 { if (u.useCov == 0u) { return 1.0; } return ld(tc, p).a; }

// source-over with opacity and coverage; the pipeline's fixed-function blend adds dst * (1 - src.a)
@fragment fn fs_over(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  return ld(ta, p) * (u.alpha * cov(p));
}

fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.3, 0.59, 0.11)); }
fn clipColor(c: vec3f) -> vec3f {
  let l = lum(c); let n = min(c.r, min(c.g, c.b)); let x = max(c.r, max(c.g, c.b));
  var o = c;
  if (n < 0.0) { o = l + (o - l) * l / (l - n); }
  if (x > 1.0) { o = l + (o - l) * (1.0 - l) / (x - l); }
  return o;
}
fn setLum(c: vec3f, l: f32) -> vec3f { return clipColor(c + (l - lum(c))); }
fn sat(c: vec3f) -> f32 { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
fn setSat(c: vec3f, s: f32) -> vec3f {
  let n = min(c.r, min(c.g, c.b)); let x = max(c.r, max(c.g, c.b));
  if (x > n) { return (c - n) * s / (x - n); }
  return vec3f(0.0);
}
fn softD(b: f32) -> f32 { if (b <= 0.25) { return ((16.0 * b - 12.0) * b + 4.0) * b; } return sqrt(b); }
fn sep(m: u32, b: f32, s: f32) -> f32 {
  switch (m) {
    case 1u: { return b * s; }
    case 2u: { return b + s - b * s; }
    case 3u: { if (b <= 0.5) { return s * 2.0 * b; } let t = 2.0 * b - 1.0; return s + t - s * t; }
    case 4u: { return min(b, s); }
    case 5u: { return max(b, s); }
    case 6u: { if (b == 0.0) { return 0.0; } if (s >= 1.0) { return 1.0; } return min(1.0, b / (1.0 - s)); }
    case 7u: { if (b >= 1.0) { return 1.0; } if (s <= 0.0) { return 0.0; } return 1.0 - min(1.0, (1.0 - b) / s); }
    case 8u: { if (s <= 0.5) { return b - (1.0 - 2.0 * s) * b * (1.0 - b); } return b + (2.0 * s - 1.0) * (softD(b) - b); }
    case 9u: { if (s <= 0.5) { return b * 2.0 * s; } let t = 2.0 * s - 1.0; return b + t - b * t; }
    case 10u: { return abs(b - s); }
    case 11u: { return b + s - 2.0 * b * s; }
    default: { return s; }
  }
}
// canvas-painter's BLEND table, by CGBlendMode raw value: 0 source-over, 1-11 separable, 12-15 non-separable, 16-25 and 27 Porter-Duff
fn blendf(s: vec4f, d: vec4f, m: u32) -> vec4f {
  if (m == 0u) { return s + d * (1.0 - s.a); }
  if (m <= 15u) {
    let cs = select(vec3f(0.0), s.rgb / s.a, s.a > 0.0);
    let cb = select(vec3f(0.0), d.rgb / d.a, d.a > 0.0);
    var bl: vec3f;
    if (m <= 11u) { bl = vec3f(sep(m, cb.r, cs.r), sep(m, cb.g, cs.g), sep(m, cb.b, cs.b)); }
    else if (m == 12u) { bl = setLum(setSat(cs, sat(cb)), lum(cb)); }
    else if (m == 13u) { bl = setLum(setSat(cb, sat(cs)), lum(cb)); }
    else if (m == 14u) { bl = setLum(cs, lum(cb)); }
    else { bl = setLum(cb, lum(cs)); }
    let a = s.a + d.a - s.a * d.a;
    return vec4f(s.rgb * (1.0 - d.a) + d.rgb * (1.0 - s.a) + s.a * d.a * bl, a);
  }
  switch (m) {
    case 16u: { return vec4f(0.0); }
    case 17u: { return s; }
    case 18u: { return s * d.a; }
    case 19u: { return s * (1.0 - d.a); }
    case 20u: { return s * d.a + d * (1.0 - s.a); }
    case 21u: { return d + s * (1.0 - d.a); }
    case 22u: { return d * s.a; }
    case 23u: { return d * (1.0 - s.a); }
    case 24u: { return d * s.a + s * (1.0 - d.a); }
    case 25u: { return s * (1.0 - d.a) + d * (1.0 - s.a); }
    case 27u: { return min(s + d, vec4f(1.0)); }
    default: { return s + d * (1.0 - s.a); }
  }
}
// any blend mode: src (ta, with opacity) onto dst (tb), inside the coverage (tc)
@fragment fn fs_blend(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let s = ld(ta, p) * u.alpha; let d = ld(tb, p);
  return mix(d, blendf(s, d, u.mode), cov(p));
}
// mask: the layer (ta) times the mask's alpha (tb), or one minus it
@fragment fn fs_mask(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy); let m = ld(tb, p).a;
  return ld(ta, p) * select(m, 1.0 - m, u.inverse == 1u);
}
// one direction of a Gaussian blur (standard deviation sigma, radius ceil(3 sigma)); outside the texture is transparent
@fragment fn fs_blur(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy); let d = vec2i(u.dirx, u.diry);
  var acc = vec4f(0.0); var sum = 0.0;
  let k2 = -0.5 / (u.sigma * u.sigma);
  for (var k = -u.radius; k <= u.radius; k++) { let w = exp(f32(k * k) * k2); acc += w * ld(ta, p + d * k); sum += w; }
  return acc / sum;
}
@fragment fn fs_copy(@builtin(position) pos: vec4f) -> @location(0) vec4f { return ld(ta, vec2i(pos.xy)); }
// drop shadow: the blurred alpha (tb) offset by (offx, offy) device pixels, in the shadow color
fn la(p: vec2i) -> f32 { return ld(tb, p).a; }
@fragment fn fs_shadow(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let q = pos.xy - vec2f(u.offx, u.offy) - 0.5; let q0 = floor(q); let f = q - q0; let i = vec2i(q0);
  let a = mix(mix(la(i), la(i + vec2i(1, 0)), f.x), mix(la(i + vec2i(0, 1)), la(i + vec2i(1, 1)), f.x), f.y);
  return u.color * a;
}
`;

// The Gaussian blur as a compute pass along rows (or columns), over the rows and columns the blurred content can reach (its bounds, see opsBounds, plus the radius): a workgroup reads its 256 pixels and the radius on each side into workgroup memory once, then each
// invocation sums its 2 radius + 1 taps with the normalized weights (exp(-k^2 / 2 sigma^2), k = -radius ... radius, radius = ceil(3 sigma)). Outside the texture is transparent.
const R_MAX = 384;   // 256 + 2 R_MAX vec4f = 16 KiB of workgroup memory, WebGPU's guaranteed limit; a wider blur runs fs_blur (the same sum, read from the texture)
const BLUR_WGSL = /* wgsl */`
struct B { len: i32, radius: i32, vertical: u32, lo: i32, hi: i32, line0: i32, pad0: i32, pad1: i32 };
@group(0) @binding(0) var<uniform> b: B;
@group(0) @binding(1) var bsrc: texture_2d<f32>;
@group(0) @binding(2) var bdst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<storage, read> wts: array<f32>;
var<workgroup> tile: array<vec4f, ${256 + 2 * R_MAX}>;
@compute @workgroup_size(256)
fn cs_blur(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let r = b.radius; let start = b.lo + i32(wg.x) * 256; let line = b.line0 + i32(wg.y); let n = 256 + 2 * r;
  for (var i = i32(li); i < n; i += 256) {
    let t = start - r + i;
    var p = vec2i(t, line); if (b.vertical == 1u) { p = vec2i(line, t); }
    var v = vec4f(0.0);
    if (t >= 0 && t < b.len) { v = textureLoad(bsrc, p, 0); }
    tile[i] = v;
  }
  workgroupBarrier();
  let x = start + i32(li);
  if (x >= b.hi) { return; }
  var acc = vec4f(0.0);
  for (var k = 0; k <= 2 * r; k++) { acc += wts[k] * tile[i32(li) + k]; }
  var q = vec2i(x, line); if (b.vertical == 1u) { q = vec2i(line, x); }
  textureStore(bdst, q, acc);
}
`;
const IFMT = 'rgba8unorm';   // the renderer's own textures (a storage format everywhere); the WebGPU canvas takes the browser's preferred format
const clamp8 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
const NAMED_BLEND = (raw) => (raw === 26 || raw > 27 || raw < 0 ? null : raw);   // 26 plusDarker has no canvas form (canvas-painter: drawn source-over, reported)

/** A frame's op stream as a tree of surfaces. Surface: { items: [run | child], leafBlend }; run: { cmds (the run's ops after the clip state it
 *  starts in), leaves }; child: { cmd (the layer op), start, end (indices), clip (the parent's clip state ops), content: Surface, mask: Surface|null }. */
export function compile(commands) {
  // canvas-painter's trivialLayers: a layer with nothing to apply and no blend inside it is its content painted in place
  const trivial = new Map(), open = [];
  commands.forEach((c, i) => {
    if (c.kind === 'layer') open.push({ i, plain: c.alpha === 1 && !c.blend && !c.filters && !c.shadow && !c.mask, blendInside: false });
    else if (c.kind === 'endLayer') { const t = open.pop(); if (!t) return; trivial.set(t.i, t.plain && !t.blendInside); if (t.blendInside && open.length) open[open.length - 1].blendInside = true; }
    else if (c.blend && open.length) open[open.length - 1].blendInside = true;
  });
  const surface = () => ({ items: [], leafBlend: false, state: [], run: null });
  const root = surface(), stack = [];
  let cur = root;
  const runOf = (s) => (s.run ??= (s.items.push({ run: true, prefix: s.state.slice(), ops: [], leaves: 0 }), s.items[s.items.length - 1]));
  const closeRun = (s) => { s.run = null; };
  commands.forEach((c, i) => {
    switch (c.kind) {
      case 'save': runOf(cur).ops.push(c); cur.state.push(c); break;
      case 'clip': runOf(cur).ops.push(c); cur.state.push(c); break;
      case 'restore': { runOf(cur).ops.push(c); const k = cur.state.map((x) => x.kind).lastIndexOf('save'); if (k >= 0) cur.state.length = k; break; }
      case 'layer': {
        if (trivial.get(i)) { stack.push({ noop: true }); break; }
        closeRun(cur);
        const child = { cmd: c, start: i, end: -1, clip: cur.state.filter((x) => x.kind !== 'save'), clipOps: cur.state.slice(), content: surface(), mask: null };
        cur.items.push(child); stack.push({ parent: cur, child }); cur = child.content;
        break;
      }
      case 'mask': {
        const top = [...stack].reverse().find((t) => !t.noop); if (!top) break;
        closeRun(cur); top.child.mask = surface(); cur = top.child.mask;
        break;
      }
      case 'endLayer': {
        const top = stack.pop(); if (!top || top.noop) break;
        closeRun(cur); top.child.end = i; cur = top.parent; closeRun(cur);
        break;
      }
      default: { const r = runOf(cur); r.ops.push(c); r.leaves++; if (c.blend) cur.leafBlend = true; }
    }
  });
  return { root, unbalanced: stack.length > 0 };
}

/** The sub-frame of a run: its starting clip state, its ops, and restores for the saves left open (paint() starts from a clean state). */
function runCommands(prefix, ops) {
  const cmds = [...prefix, ...ops]; let depth = 0;
  for (const c of cmds) { if (c.kind === 'save') depth++; else if (c.kind === 'restore' && depth > 0) depth--; }
  for (let i = 0; i < depth; i++) cmds.push({ kind: 'restore' });
  return cmds;
}

/** A conservative bound of what `ops` can paint, in device pixels [x0, y0, x1, y1) inside the W x H surface, or null when an op cannot be bounded. It only limits the work
 *  of a blur (what lies outside is transparent in the source), never what is drawn: a bound that were too small would show as a cut shadow in tests/gpu-render.test.mjs. */
export function opsBounds(ops, scale, W, H) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, extra = 0;
  const add = (t, x, y, pad = 0) => {
    const px = t ? t[0] * x + t[2] * y + t[4] : x, py = t ? t[1] * x + t[3] * y + t[5] : y;
    x0 = Math.min(x0, px - pad); x1 = Math.max(x1, px + pad); y0 = Math.min(y0, py - pad); y1 = Math.max(y1, py + pad);
  };
  const box = (t, x, y, w, h, pad = 0) => { add(t, x, y, pad); add(t, x + w, y, pad); add(t, x, y + h, pad); add(t, x + w, y + h, pad); };
  const path = (t, d, pad) => { for (let i = 0; i < d.length;) { const n = [3, 3, 5, 7, 1][d[i]]; if (!n) return false; for (let k = i + 1; k + 1 < i + n; k += 2) add(t, d[k], d[k + 1], pad); i += n; } return true; };
  for (const c of ops) {
    const t = c.transform ?? null, tpad = t ? Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]), 1) : 1;
    switch (c.kind) {
      case 'save': case 'restore': case 'clip': case 'mask': case 'endLayer': break;
      case 'layer':
        if (c.shadow) extra += 3 * Math.abs(c.shadow.r) + Math.max(Math.abs(c.shadow.dx), Math.abs(c.shadow.dy));
        for (const f of c.filters ?? []) if (f.f === 'blur') extra += 3 * Math.abs(f.r);
        break;
      case 'text': {
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
        const size = c.size ?? 17, w = Number.isFinite(c.w) ? c.w + (c.letterSpacing ?? 0) * (c.text?.length ?? 0) : (c.text?.length ?? 0) * size * 1.5;
        box(t, c.x - size, c.y - (c.ascent ?? size) - size, w + 2 * size, (c.ascent ?? size) + (c.descent ?? size) + 2 * size);
        break;
      }
      case 'stroke': { if (!c.d) return null; const w = c.stroke?.w ?? 1, pad = (w / 2) * Math.max(c.stroke?.miter ?? 10, 1.5) * tpad + 1; if (!path(t, c.d, pad)) return null; break; }
      default:
        if (c.d) { if (!path(t, c.d, 1)) return null; }
        else if ([c.x, c.y, c.w, c.h].every(Number.isFinite)) box(t, c.x, c.y, c.w, c.h, 1);
        else return null;
    }
  }
  if (x0 > x1) return [0, 0, 0, 0];
  const pad = extra + 2 / scale;
  return [Math.max(0, Math.floor((x0 - pad) * scale)), Math.max(0, Math.floor((y0 - pad) * scale)), Math.min(W, Math.ceil((x1 + pad) * scale)), Math.min(H, Math.ceil((y1 + pad) * scale))];
}
const grow = (b, r) => b && [Math.max(0, b[0] - r), Math.max(0, b[1] - r), b[2] + r, b[3] + r];

/** Why a layer is drawn whole by the 2D path (null: composited on the GPU). */
function flattenReason(child, scale) {
  if (child.content.leafBlend || child.mask?.leafBlend) return 'a blend mode on a shape inside the layer';
  for (const f of child.cmd.filters ?? []) {
    if (f.f === 'matrix') return 'a color matrix filter';
    if (f.f === 'blur' && f.r * scale > MAX_GPU_FILTER_SIGMA) return `a blur wider than ${MAX_GPU_FILTER_SIGMA} device pixels`;
  }
  return null;
}

/** Creates the GPU renderer, or answers why it cannot: { ok: true, renderer } | { ok: false, reason }. */
export async function createGpuRenderer({ onLost } = {}) {
  const gpu = globalThis.navigator?.gpu;
  if (!gpu) return { ok: false, reason: 'WebGPU is not available in this browser (navigator.gpu is missing)' };
  if (typeof OffscreenCanvas === 'undefined') return { ok: false, reason: 'OffscreenCanvas is not available in this browser' };
  let adapter, device;
  try { adapter = await gpu.requestAdapter(); } catch (e) { return { ok: false, reason: `the WebGPU adapter request failed (${e?.message ?? e})` }; }
  if (!adapter) return { ok: false, reason: 'the browser offers no WebGPU adapter' };
  try { device = await adapter.requestDevice(); } catch (e) { return { ok: false, reason: `the WebGPU device request failed (${e?.message ?? e})` }; }
  const info = adapter.info ?? {};
  const adapterName = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unnamed adapter';
  const format = gpu.getPreferredCanvasFormat();
  const r = { device, format, adapterName, fallbackAdapter: !!(info.isFallbackAdapter ?? adapter.isFallbackAdapter), lost: null, error: null };
  device.lost.then((l) => { r.lost = `the WebGPU device was lost (${l.reason ?? 'unknown'}${l.message ? `: ${l.message}` : ''})`; onLost?.(r.lost); });
  device.addEventListener?.('uncapturederror', (e) => { r.error ??= `WebGPU error: ${e.error?.message ?? e.error}`; });

  const module = device.createShaderModule({ code: WGSL });
  const tex = (sampleType) => ({ visibility: GPUShaderStage.FRAGMENT, texture: { sampleType } });
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }, { binding: 1, ...tex('float') }, { binding: 2, ...tex('float') }, { binding: 3, ...tex('float') }] });
  const plLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipe = (entryPoint, blend, fmt = IFMT) => device.createRenderPipeline({ layout: plLayout, vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint, targets: [{ format: fmt, ...(blend ? { blend } : {}) }] }, primitive: { topology: 'triangle-list' } });
  const overBlend = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } };
  const P = { over: pipe('fs_over', overBlend), blend: pipe('fs_blend'), mask: pipe('fs_mask'), blur: pipe('fs_blur'), shadow: pipe('fs_shadow'), present: pipe('fs_copy', null, format) };
  const blurModule = device.createShaderModule({ code: BLUR_WGSL });
  const blurLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }, { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } }, { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: IFMT } }, { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
  const blurPipe = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [blurLayout] }), compute: { module: blurModule, entryPoint: 'cs_blur' } });
  // a compile error is a creation failure: said by name, the CPU path draws
  const bad = [...((await module.getCompilationInfo?.())?.messages ?? []), ...((await blurModule.getCompilationInfo?.())?.messages ?? [])].find((m) => m.type === 'error');
  if (bad) { device.destroy(); return { ok: false, reason: `the GPU renderer's shader did not compile (${bad.message})` }; }

  const USAGE = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.STORAGE_BINDING;
  let W = 0, H = 0, present = null, pctx = null, raster = null, pool = [], allTemp = new Set();
  const cache = new Map();   // key -> { texture, frame, bytes }
  let cacheBytes = 0, seen = new Set(), seenNow = new Set(), frameNo = 0, generation = 0;
  let ubuf = null, uoff = 0, enc = null;
  const UBUF = 256 * 1024;
  const stats = { frames: 0, cpuFrames: 0, cpuFrameReasons: {}, runs: 0, rasterized: 0, cacheHits: 0, layersGpu: 0, layersFlattened: 0, flattenReasons: {}, blurs: 0, shadows: 0, masks: 0, blends: 0, uploads: 0, submits: 0 };

  function resize(w, h) {
    if (w === W && h === H) return;
    W = w; H = h;
    for (const t of pool) t.destroy(); pool = []; allTemp.clear();
    for (const e of cache.values()) e.texture.destroy(); cache.clear(); cacheBytes = 0; seen.clear();
    present = new OffscreenCanvas(w, h); pctx = present.getContext('webgpu');
    pctx.configure({ device, format, alphaMode: 'premultiplied', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    // the 2D rasterizer: an OffscreenCanvas, as canvas-painter's layer canvases; its image is taken with transferToImageBitmap (a definite snapshot of what was just drawn)
    const off = new OffscreenCanvas(w, h);
    raster = { canvas: off, ctx: off.getContext('2d') };
  }
  const acquire = () => { const t = pool.pop() ?? device.createTexture({ size: [W, H], format: IFMT, usage: USAGE }); allTemp.add(t); return t; };
  const release = (t) => { if (t && allTemp.has(t)) { allTemp.delete(t); pool.push(t); } };
  const flush = () => { if (enc) { device.queue.submit([enc.finish()]); stats.submits++; } enc = device.createCommandEncoder(); };
  function uniforms(o = {}) {
    if (!ubuf || uoff + 256 > UBUF) { if (ubuf) flush(); ubuf = device.createBuffer({ size: UBUF, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); uoff = 0; }
    const a = new ArrayBuffer(64), f = new Float32Array(a), u = new Uint32Array(a), i = new Int32Array(a);
    f.set(o.color ?? [0, 0, 0, 0], 0); f[4] = o.alpha ?? 1; u[5] = o.mode ?? 0; u[6] = o.cov ? 1 : 0; u[7] = o.inverse ? 1 : 0;
    f[8] = o.sigma ?? 0; i[9] = o.radius ?? 0; i[10] = o.dir?.[0] ?? 0; i[11] = o.dir?.[1] ?? 0; f[12] = o.off?.[0] ?? 0; f[13] = o.off?.[1] ?? 0;
    device.queue.writeBuffer(ubuf, uoff, a); const off = uoff; uoff += 256; return off;
  }
  /** One full-screen pass of `pipeline` into `target` (load keeps what is there: the over pipeline blends onto it). */
  function pass(pipeline, target, { a, b, c, load = false, ...u } = {}) {
    const off = uniforms(u), view = (t) => (t ?? target ?? a).createView();
    const bg = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: ubuf, offset: off, size: 64 } }, { binding: 1, resource: view(a) }, { binding: 2, resource: view(b ?? a) }, { binding: 3, resource: view(c ?? a) }] });
    const p = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: load ? 'load' : 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store' }] });
    p.setPipeline(pipeline); p.setBindGroup(0, bg); p.draw(3); p.end();
  }
  const clear = (t) => { const p = enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store' }] }); p.end(); };

  /** The texture of a sub-frame rasterized by the 2D code: from the cache when the same ops were drawn in the previous frame too. */
  const skipped = [];
  function rasterize(cmds, inLayer) {
    const rs = raster, key = `${generation}|${JSON.stringify(cmds)}`;
    seenNow.add(key);
    const hit = cache.get(key);
    if (hit) { hit.frame = frameNo; stats.cacheHits++; return { texture: hit.texture, temp: false }; }
    for (const s of paint(rs.ctx, { commands: cmds }, scaleNow)) if (!skipped.includes(s)) skipped.push(s);
    stats.rasterized++;
    flush();   // the upload is a queue operation: what the encoder holds (that may still read the texture) goes first
    const keep = seen.has(key);
    const texture = keep ? device.createTexture({ size: [W, H], format: IFMT, usage: USAGE }) : acquire();
    const image = rs.canvas.transferToImageBitmap();
    device.queue.copyExternalImageToTexture({ source: image }, { texture, premultipliedAlpha: true }, [W, H]); image.close(); stats.uploads++;
    if (keep) { cache.set(key, { texture, frame: frameNo, bytes: W * H * 4 }); cacheBytes += W * H * 4; }
    return { texture, temp: !keep };
  }
  let scaleNow = 1;
  let frameBuffers = [];
  /** Blurs t; `box` [x0, y0, x1, y1] (device pixels, exclusive end) bounds what t holds (null: anywhere): only what the blur can reach from it is computed. */
  function blur(t, sigma, box) {
    const radius = Math.ceil(3 * sigma), h = acquire(), v = acquire();
    if (radius > R_MAX || !box) { pass(P.blur, h, { a: t, sigma, radius, dir: [1, 0] }); pass(P.blur, v, { a: h, sigma, radius, dir: [0, 1] }); release(h); return v; }
    const w = new Float32Array(2 * radius + 1); let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += (w[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma)));
    for (let k = 0; k < w.length; k++) w[k] /= sum;
    const wb = device.createBuffer({ size: Math.max(16, w.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(wb, 0, w); frameBuffers.push(wb);
    clear(h); clear(v);   // outside what the passes write, the blur is transparent
    const [x0, y0, x1, y1] = box, gx0 = Math.max(0, x0 - radius), gx1 = Math.min(W, x1 + radius), gy0 = Math.max(0, y0 - radius), gy1 = Math.min(H, y1 + radius);
    if (gx1 <= gx0 || gy1 <= gy0 || y1 <= y0) { release(h); return v; }
    // rows y0..y1 along x (gx0..gx1), then columns gx0..gx1 along y (gy0..gy1)
    for (const [src, dst, vertical, lo, hi, line0, lines] of [[t, h, 0, gx0, gx1, y0, y1 - y0], [h, v, 1, gy0, gy1, gx0, gx1 - gx0]]) {
      const ub = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(ub, 0, new Int32Array([vertical ? H : W, radius, vertical, lo, hi, line0, 0, 0])); frameBuffers.push(ub);
      const bg = device.createBindGroup({ layout: blurLayout, entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 1, resource: src.createView() }, { binding: 2, resource: dst.createView() }, { binding: 3, resource: { buffer: wb } }] });
      const cp = enc.beginComputePass(); cp.setPipeline(blurPipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil((hi - lo) / 256), lines); cp.end();
    }
    release(h); return v;
  }
  function coverage(child, inLayer) {
    if (!child.clip.length) return null;
    return rasterize(runCommands(child.clipOps, [{ kind: 'rect', x: -1e5, y: -1e5, w: 2e5, h: 2e5, rgba: [1, 1, 1, 1] }]), inLayer);
  }
  /** The layer's image before its shadow, opacity and blend: its content, masked, filtered. */
  function layerSource(child, commands, inLayer) {
    const why = flattenReason(child, scaleNow), inner = commands.slice(child.start + 1, child.end);
    let box = opsBounds(inner, scaleNow, W, H);
    if (why) {
      stats.layersFlattened++; stats.flattenReasons[why] = (stats.flattenReasons[why] ?? 0) + 1;
      const { alpha, blend, shadow, ...rest } = child.cmd;
      for (const f of child.cmd.filters ?? []) if (f.f === 'blur') box = grow(box, Math.ceil(3 * f.r * scaleNow) + 1);
      return { ...rasterize([{ ...rest, alpha: 1 }, ...inner, { kind: 'endLayer' }], inLayer), box };
    }
    stats.layersGpu++;
    let t = drawSurface(child.content, true);
    if (child.mask) {
      const m = drawSurface(child.mask, true), o = acquire(); stats.masks++;
      pass(P.mask, o, { a: t, b: m, inverse: !!child.cmd.maskInverse }); release(t); release(m); t = o;
    }
    for (const f of child.cmd.filters ?? []) {
      if (f.f !== 'blur') continue;
      if (f.opaque && !skipped.includes('blur with normalized (opaque) edges')) skipped.push('blur with normalized (opaque) edges');
      if (f.r * scaleNow <= 0) continue;
      const o = blur(t, f.r * scaleNow, box); release(t); t = o; stats.blurs++; box = grow(box, Math.ceil(3 * f.r * scaleNow) + 1);
    }
    return { texture: t, temp: true, box };
  }
  /** Composites the layer onto `target` (returns the target, which may be a new texture). */
  function composite(target, child, commands, inLayer) {
    const c0 = child.cmd, src = layerSource(child, commands, inLayer), cov = coverage(child, inLayer);
    let s = src.texture, sTemp = src.temp;
    let mode = c0.blend ? NAMED_BLEND(c0.blend) : 0;
    if (mode === null) { if (!skipped.includes(`blend mode ${c0.blend}`)) skipped.push(`blend mode ${c0.blend}`); mode = 0; }
    const put = (tex) => {
      if (mode === 0) pass(P.over, target, { a: tex, c: cov?.texture, alpha: c0.alpha, cov: !!cov, load: true });
      else { const o = acquire(); stats.blends++; pass(P.blend, o, { a: tex, b: target, c: cov?.texture, alpha: c0.alpha, cov: !!cov, mode }); release(target); target = o; }
    };
    // the canvas draws a shadow first, on its own, with the layer's opacity, blend mode and clip, then the layer the same way (measured: tests/gpu-render.test.mjs)
    if (c0.shadow) {
      const sh = c0.shadow, a = Math.min(1, Math.max(0, sh.rgba[3])), qa = Math.round(a * 255) / 255;
      const color = [clamp8(sh.rgba[0]) / 255 * qa, clamp8(sh.rgba[1]) / 255 * qa, clamp8(sh.rgba[2]) / 255 * qa, qa];
      const sigma = sh.r * scaleNow, blurred = sigma > 0 ? blur(s, sigma, src.box) : s, o = acquire(); stats.shadows++;
      pass(P.shadow, o, { a: s, b: blurred, color, off: [sh.dx * scaleNow, sh.dy * scaleNow] });
      if (blurred !== s) release(blurred);
      put(o); release(o);
    }
    put(s);
    if (sTemp) release(s);
    if (cov?.temp) release(cov.texture);
    return target;
  }
  let commandsNow = null;
  function drawSurface(surface, inLayer = false) {
    let target = null;
    for (const item of surface.items) {
      if (item.run) {
        if (!item.leaves) continue;
        stats.runs++;
        const r = rasterize(runCommands(item.prefix, item.ops), inLayer);
        if (!target) { target = acquire(); enc.copyTextureToTexture({ texture: r.texture }, { texture: target }, [W, H]); }
        else pass(P.over, target, { a: r.texture, load: true });
        if (r.temp) release(r.texture);
      } else {
        if (!target) { target = acquire(); clear(target); }
        target = composite(target, item, commandsNow, inLayer);
      }
    }
    if (!target) { target = acquire(); clear(target); }
    return target;
  }

  const renderer = {
    adapterName: r.adapterName, format, fallbackAdapter: r.fallbackAdapter, stats, device,
    get lost() { return r.lost; }, get error() { return r.error; },
    /** Bitmaps, images or fonts changed: cached rasterizations are not reused. */
    invalidate() { generation++; },
    /** Renders one frame at width x height device pixels; returns { bitmap (ImageBitmap), skipped } or { cpu: reason } when the frame is drawn by the 2D path. */
    render(frame, width, height, scale) {
      if (r.lost) throw new Error(r.lost);
      if (r.error) throw new Error(r.error);
      const { root, unbalanced } = compile(frame.commands ?? []);
      if (root.leafBlend || unbalanced) {
        const why = unbalanced ? 'unbalanced layer ops' : 'a blend mode on a shape at the top level';
        stats.cpuFrames++; stats.cpuFrameReasons[why] = (stats.cpuFrameReasons[why] ?? 0) + 1;
        return { cpu: why };
      }
      resize(width, height); scaleNow = scale; frameNo++; stats.frames++; skipped.length = 0; seenNow = new Set(); commandsNow = frame.commands;
      uoff = 0; enc = device.createCommandEncoder();   // the uniforms of the previous frame were submitted: their space is written again from the start
      const out = drawSurface(root);
      const shown = pctx.getCurrentTexture();
      pass(P.present, shown, { a: out }); release(out);
      device.queue.submit([enc.finish()]); stats.submits++; enc = null;
      for (const b of frameBuffers) b.destroy(); frameBuffers = [];
      // the cache keeps what was drawn in this frame, then the least recently drawn, within CACHE_BYTES
      seen = seenNow;
      if (cacheBytes > CACHE_BYTES) for (const [k, e] of [...cache].sort((x, y) => x[1].frame - y[1].frame)) { if (cacheBytes <= CACHE_BYTES || e.frame === frameNo) break; e.texture.destroy(); cache.delete(k); cacheBytes -= e.bytes; }
      for (const [k, e] of cache) if (e.frame < frameNo - 1 && !seen.has(k)) { e.texture.destroy(); cache.delete(k); cacheBytes -= e.bytes; }
      return { bitmap: present.transferToImageBitmap(), skipped: skipped.slice() };
    },
    /** Waits until the GPU has finished what was submitted (timing). */
    done: () => device.queue.onSubmittedWorkDone(),
    destroy() { for (const t of pool) t.destroy(); for (const e of cache.values()) e.texture.destroy(); cache.clear(); pool = []; device.destroy(); },
    get cacheEntries() { return cache.size; },
  };
  return { ok: true, renderer };
}
