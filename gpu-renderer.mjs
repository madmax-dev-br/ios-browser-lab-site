// The GPU renderer (Controls › Execution › Rendering: CPU (default) / GPU (WebGPU, automatic CPU fallback)).
//
// What runs where. A frame is the op stream canvas-painter.mjs paints (save / restore / clip, layer ... endLayer with alpha, blend, filters,
// shadow and mask, and the leaves: shapes, paths, strokes, text, gradients, images, bitmaps). This renderer splits it into a tree of surfaces
// (the frame, each non-trivial layer, each layer's mask) and runs of leaves between the layers:
//   - uncached runs of leaves and complex clips for a frame are shelf-packed into a single 2D OffscreenCanvas atlas and rasterized by the SAME
//     2D canvas code (canvas-painter.mjs paint()), uploaded to WebGPU in ONE copyExternalImageToTexture per frame (instead of one Skia flush per run);
//   - each run, layer, mask, coverage clip and blur is bounded to its tight device-pixel rectangle (opsBounds) and backed by bucket-pooled textures,
//     with integer axis-aligned rect clips applied directly in the shader;
//   - consecutive source-over composites (runs, shadows and layers) are batched into a single WebGPU render pass (rendering directly onto the swapchain
//     texture when the root surface needs no non-over blend modes), with one queue.submit per frame and staged uniform uploads;
//   - drop-shadow blurs run an alpha-only separable Gaussian compute pass (downsampled 2x/4x for wide shadows sigma >= 8 / 18, matching Chrome's
//     Gaussian within <= 2/255) and cached runs reuse both their rasterized texture and their blurred shadow/filter textures across frames.
// What the GPU does not do is drawn by the 2D path and counted by name in the stats (never silent): a layer with a color-matrix filter, a layer
// with a leaf blend mode inside it, or a blur filter wider than MAX_GPU_FILTER_SIGMA (the browser's own blur approximates wide Gaussians by
// downsampling; an exact Gaussian would differ from the CPU path) is rasterized whole by the 2D code and then composited on the GPU; a frame with
// a leaf blend mode at its top level is drawn whole by the 2D path.
// The result is presented into the page's 2D device canvas (or returned as an ImageBitmap when no targetCtx is given), so Photo, Record and every
// reader of the device canvas see the same pixels on both paths. tests/gpu-render.test.mjs compares both paths pixel by pixel.
import { paint } from './engines/source-dev/host/canvas-painter.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3';

/** Blur filters at most this wide (standard deviation in device pixels) are blurred on the GPU; wider ones by the 2D path (see above). Measured in Chrome
 *  (Metal): the canvas's filter blur matches an exact Gaussian to within 1/255 up to sigma 10 and is 3/255 off at sigma 20 (it downsamples); at sigma 12 the
 *  GPU's result has 3 pixels over 2/255 on a test frame (tests/gpu-render.test.mjs, "blur 4 pt"). Shadows are a Gaussian of any width in Chrome: always on the GPU. */
export const MAX_GPU_FILTER_SIGMA = 12;
const CACHE_BYTES = 24 * 1048576;
const POOL_MAX_BYTES = 16 * 1048576;
const DIRTY_FLUSH_BYTES = 16 * 1048576;

// Bounded-quad WGSL shader: every surface (a, b, c, dst) carries its screen-pixel origin, logical size and atlas offset (ox, oy).
const WGSL = /* wgsl */`
struct U {
  color: vec4f,      // 0..16
  drawRect: vec4f,   // 16..32: (x0, y0, x1, y1) in target-local pixel coords
  dstInfo: vec4f,    // 32..48: (dstOriginX, dstOriginY, dstTexW, dstTexH)
  aRect: vec4i,      // 48..64: (ax, ay, aw, ah) in screen pixel coords
  bRect: vec4i,      // 64..80: (bx, by, bw, bh) (shadow: bx,by in screen px; bw,bh in tb texels)
  cRect: vec4i,      // 80..96: (cx, cy, cw, ch) in screen pixel coords
  clipRect: vec4i,   // 96..112: (cx0, cy0, cx1, cy1) in screen pixel coords
  abOff: vec4i,      // 112..128: (aOx, aOy, bOx, bOy) atlas texel offsets
  cOffDir: vec4i,    // 128..144: (cOx, cOy, dirx, diry)
  alpha: f32,        // 144
  mode: u32,         // 148
  useCov: u32,       // 152
  inverse: u32,      // 156
  sigma: f32,        // 160
  radius: i32,       // 164
  offx: f32,         // 168
  offy: f32,         // 172
  bInvScale: f32,    // 176: 1.0 / downsample factor for shadow alpha texture tb
  p0: f32,           // 180
  p1: f32,           // 184
  p2: f32,           // 188
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var ta: texture_2d<f32>;
@group(0) @binding(2) var tb: texture_2d<f32>;
@group(0) @binding(3) var tc: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var corners = array<vec2f, 6>(
    vec2f(u.drawRect.x, u.drawRect.y),
    vec2f(u.drawRect.z, u.drawRect.y),
    vec2f(u.drawRect.x, u.drawRect.w),
    vec2f(u.drawRect.z, u.drawRect.y),
    vec2f(u.drawRect.z, u.drawRect.w),
    vec2f(u.drawRect.x, u.drawRect.w),
  );
  let p = corners[i];
  return vec4f((p.x / u.dstInfo.z) * 2.0 - 1.0, 1.0 - (p.y / u.dstInfo.w) * 2.0, 0.0, 1.0);
}
fn ld(t: texture_2d<f32>, screenP: vec2i, r: vec4i, texOff: vec2i) -> vec4f {
  let q = screenP - r.xy;
  if (q.x < 0 || q.y < 0 || q.x >= r.z || q.y >= r.w) { return vec4f(0.0); }
  return textureLoad(t, q + texOff, 0);
}
fn cov(screenP: vec2i) -> f32 {
  if (screenP.x < u.clipRect.x || screenP.y < u.clipRect.y || screenP.x >= u.clipRect.z || screenP.y >= u.clipRect.w) { return 0.0; }
  if (u.useCov == 0u) { return 1.0; }
  return ld(tc, screenP, u.cRect, u.cOffDir.xy).a;
}

// source-over with opacity and coverage; the pipeline's fixed-function blend adds dst * (1 - src.a)
@fragment fn fs_over(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy) + vec2i(i32(u.dstInfo.x), i32(u.dstInfo.y));
  return ld(ta, p, u.aRect, u.abOff.xy) * (u.alpha * cov(p));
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
// any blend mode: src (ta, with opacity) onto dst (tb), inside the coverage (clipRect + tc)
@fragment fn fs_blend(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy) + vec2i(i32(u.dstInfo.x), i32(u.dstInfo.y));
  let s = ld(ta, p, u.aRect, u.abOff.xy) * u.alpha; let d = ld(tb, p, u.bRect, u.abOff.zw);
  return mix(d, blendf(s, d, u.mode), cov(p));
}
// mask: the layer (ta) times the mask's alpha (tb), or one minus it
@fragment fn fs_mask(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy) + vec2i(i32(u.dstInfo.x), i32(u.dstInfo.y));
  let m = ld(tb, p, u.bRect, u.abOff.zw).a;
  return ld(ta, p, u.aRect, u.abOff.xy) * select(m, 1.0 - m, u.inverse == 1u);
}
// fallback Gaussian blur for radius > R_MAX
@fragment fn fs_blur(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy) + vec2i(i32(u.dstInfo.x), i32(u.dstInfo.y));
  let d = u.cOffDir.zw;
  var acc = vec4f(0.0); var sum = 0.0;
  let k2 = -0.5 / (u.sigma * u.sigma);
  for (var k = -u.radius; k <= u.radius; k++) { let w = exp(f32(k * k) * k2); acc += w * ld(ta, p + d * k, u.aRect, u.abOff.xy); sum += w; }
  return acc / sum;
}
@fragment fn fs_copy(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy) + vec2i(i32(u.dstInfo.x), i32(u.dstInfo.y));
  return ld(ta, p, u.aRect, u.abOff.xy);
}
// drop shadow bilinear alpha lookup in local texels of tb (supports 1x, 2x, 4x downsampled shadow textures)
fn laLocal(q: vec2i) -> f32 {
  if (q.x < 0 || q.y < 0 || q.x >= u.bRect.z || q.y >= u.bRect.w) { return 0.0; }
  return textureLoad(tb, q + u.abOff.zw, 0).a;
}
fn sampleShadowAlpha(sp: vec2f) -> f32 {
  let q = (sp - vec2f(u.offx, u.offy) - vec2f(f32(u.bRect.x), f32(u.bRect.y))) * u.bInvScale - 0.5;
  let q0 = floor(q); let f = q - q0; let i = vec2i(q0);
  return mix(mix(laLocal(i), laLocal(i + vec2i(1, 0)), f.x), mix(laLocal(i + vec2i(0, 1)), laLocal(i + vec2i(1, 1)), f.x), f.y);
}
@fragment fn fs_shadow(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let sp = pos.xy + u.dstInfo.xy;
  return u.color * sampleShadowAlpha(sp);
}
// direct source-over drop shadow: combines fs_shadow + opacity + coverage in one pass without an intermediate texture
@fragment fn fs_shadow_over(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let sp = pos.xy + u.dstInfo.xy;
  let a = sampleShadowAlpha(sp);
  let p = vec2i(sp);
  return u.color * (a * u.alpha * cov(p));
}
`;

// Separable 1D Gaussian blur compute passes (full RGBA + fast alpha-only for shadows) over tight surface dimensions.
const R_MAX = 384;   // 256 + 2 R_MAX vec4f = 16 KiB of workgroup memory, WebGPU's guaranteed limit; wider runs fs_blur
const BLUR_WGSL = /* wgsl */`
struct B { srcLen: i32, radius: i32, vertical: u32, dstLen: i32, srcDelta: i32, srcOffX: i32, srcOffY: i32, pad: i32 };
@group(0) @binding(0) var<uniform> b: B;
@group(0) @binding(1) var bsrc: texture_2d<f32>;
@group(0) @binding(2) var bdst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<storage, read> wts: array<f32>;
var<workgroup> tile: array<vec4f, ${256 + 2 * R_MAX}>;
@compute @workgroup_size(256)
fn cs_blur(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let r = b.radius;
  let dstStart = i32(wg.x) * 256;
  let line = i32(wg.y);
  let n = 256 + 2 * r;
  for (var i = i32(li); i < n; i += 256) {
    let dstCoord = dstStart - r + i;
    let srcCoord = dstCoord + b.srcDelta;
    var v = vec4f(0.0);
    if (srcCoord >= 0 && srcCoord < b.srcLen) {
      let p = select(vec2i(srcCoord + b.srcOffX, line + b.srcOffY), vec2i(line + b.srcOffX, srcCoord + b.srcOffY), b.vertical == 1u);
      v = textureLoad(bsrc, p, 0);
    }
    tile[i] = v;
  }
  workgroupBarrier();
  let dstCoord = dstStart + i32(li);
  if (dstCoord >= b.dstLen) { return; }
  var acc = vec4f(0.0);
  for (var k = 0; k <= 2 * r; k++) { acc += wts[k] * tile[i32(li) + k]; }
  let q = select(vec2i(dstCoord, line), vec2i(line, dstCoord), b.vertical == 1u);
  textureStore(bdst, q, acc);
}
`;

// Scalar f32 alpha-only blur (4x less shared memory & ALU for drop shadows) + 2x/4x alpha box downsample.
const SHADOW_BLUR_WGSL = /* wgsl */`
struct B { srcLen: i32, radius: i32, vertical: u32, dstLen: i32, srcDelta: i32, srcOffX: i32, srcOffY: i32, pad: i32 };
@group(0) @binding(0) var<uniform> b: B;
@group(0) @binding(1) var bsrc: texture_2d<f32>;
@group(0) @binding(2) var bdst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var<storage, read> wts: array<f32>;
var<workgroup> atile: array<f32, ${256 + 2 * R_MAX}>;
@compute @workgroup_size(256)
fn cs_blur_alpha(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let r = b.radius;
  let dstStart = i32(wg.x) * 256;
  let line = i32(wg.y);
  let n = 256 + 2 * r;
  for (var i = i32(li); i < n; i += 256) {
    let dstCoord = dstStart - r + i;
    let srcCoord = dstCoord + b.srcDelta;
    var v = 0.0;
    if (srcCoord >= 0 && srcCoord < b.srcLen) {
      let p = select(vec2i(srcCoord + b.srcOffX, line + b.srcOffY), vec2i(line + b.srcOffX, srcCoord + b.srcOffY), b.vertical == 1u);
      v = textureLoad(bsrc, p, 0).a;
    }
    atile[i] = v;
  }
  workgroupBarrier();
  let dstCoord = dstStart + i32(li);
  if (dstCoord >= b.dstLen) { return; }
  var acc = 0.0;
  for (var k = 0; k <= 2 * r; k++) { acc += wts[k] * atile[i32(li) + k]; }
  let q = select(vec2i(dstCoord, line), vec2i(line, dstCoord), b.vertical == 1u);
  textureStore(bdst, q, vec4f(0.0, 0.0, 0.0, acc));
}
`;

const DOWNSAMPLE_WGSL = /* wgsl */`
struct D { sw: i32, sh: i32, sox: i32, soy: i32, shiftX: i32, shiftY: i32, dw: i32, dh: i32, k: i32, p0: i32, p1: i32, p2: i32 };
@group(0) @binding(0) var<uniform> d: D;
@group(0) @binding(1) var dsrc: texture_2d<f32>;
@group(0) @binding(2) var ddst: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(16, 16)
fn cs_downsample_alpha(@builtin(global_invocation_id) gid: vec3u) {
  let dx = i32(gid.x); let dy = i32(gid.y);
  if (dx >= d.dw || dy >= d.dh) { return; }
  let k = d.k;
  var sum = 0.0;
  let bx = dx * k + d.shiftX;
  let by = dy * k + d.shiftY;
  for (var oy = 0; oy < k; oy++) {
    let ly = by + oy;
    if (ly < 0 || ly >= d.sh) { continue; }
    for (var ox = 0; ox < k; ox++) {
      let lx = bx + ox;
      if (lx >= 0 && lx < d.sw) {
        sum += textureLoad(dsrc, vec2i(lx + d.sox, ly + d.soy), 0).a;
      }
    }
  }
  textureStore(ddst, vec2i(dx, dy), vec4f(0.0, 0.0, 0.0, sum / f32(k * k)));
}
`;

const IFMT = 'rgba8unorm';   // the renderer's own textures (a storage format everywhere); the WebGPU canvas takes the browser's preferred format
const clamp8 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
const NAMED_BLEND = (raw) => (raw === 26 || raw > 27 || raw < 0 ? null : raw);   // 26 plusDarker has no canvas form (canvas-painter: drawn source-over, reported)
// Porter-Duff modes where blendf(0, dst, mode) != dst (affect pixels outside source bounds, inside clip).
const UNBOUNDED_MODES = new Set([16, 17, 18, 19, 22, 24]);
const BUCKETS = [64, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048, 2560, 3072, 4096, 6144, 8192];

function bucketDim(n, limit) {
  if (n >= limit) return limit;
  for (let i = 0; i < BUCKETS.length; i++) if (BUCKETS[i] >= n) return Math.min(BUCKETS[i], limit);
  return limit;
}

// Fast 96-bit deterministic structural hash (zero string allocation) + deep equality check on cache hit.
const HASH_F64 = new Float64Array(1);
const HASH_U32 = new Uint32Array(HASH_F64.buffer);
let _h1 = 0, _h2 = 0, _h3 = 0;
function mix32(v) {
  v |= 0;
  _h1 = Math.imul(_h1 ^ v, 0x85ebca6b) | 0;
  _h2 = Math.imul(_h2 ^ (v + 0x9e3779b9), 0xc2b2ae35) | 0;
  _h3 = Math.imul(_h3 ^ ((v << 13) | (v >>> 19)), 0x27d4eb2d) | 0;
}
function hashStr(s) {
  mix32(s.length);
  for (let i = 0; i < s.length; i++) mix32(s.charCodeAt(i));
}
function hashVal(v) {
  if (v === null) { mix32(0x101); return; }
  const t = typeof v;
  if (t === 'number') {
    if (Number.isInteger(v) && v >= -2147483648 && v <= 2147483647) { mix32(0x201); mix32(v | 0); return; }
    HASH_F64[0] = v;
    mix32(0x202); mix32(HASH_U32[0]); mix32(HASH_U32[1]);
    return;
  }
  if (t === 'string') { mix32(0x301); hashStr(v); return; }
  if (t === 'boolean') { mix32(v ? 0x401 : 0x402); return; }
  if (t === 'undefined') { mix32(0x501); return; }
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const n = v.length;
    mix32(0x601); mix32(n);
    for (let i = 0; i < n; i++) {
      const el = v[i];
      if (typeof el === 'number') {
        HASH_F64[0] = el;
        mix32(HASH_U32[0]); mix32(HASH_U32[1]);
      } else {
        hashVal(el);
      }
    }
    return;
  }
  mix32(0x701);
  for (const k in v) {
    const val = v[k];
    if (val === undefined) continue;
    hashStr(k);
    hashVal(val);
  }
  mix32(0x702);
}
function hashOps(gen, scale, box, cmds) {
  _h1 = 0x811c9dc5 | 0; _h2 = 0x12345678 | 0; _h3 = 0x9e3779b9 | 0;
  mix32(gen);
  HASH_F64[0] = scale; mix32(HASH_U32[0]); mix32(HASH_U32[1]);
  mix32(box[0]); mix32(box[1]); mix32(box[2]); mix32(box[3]);
  hashVal(cmds);
  return `${(_h1 >>> 0).toString(36)}:${(_h2 >>> 0).toString(36)}:${(_h3 >>> 0).toString(36)}:${cmds.length}`;
}
function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== typeof b) return false;
  if (typeof a === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (typeof a !== 'object') return false;
  const aArr = Array.isArray(a) || ArrayBuffer.isView(a);
  const bArr = Array.isArray(b) || ArrayBuffer.isView(b);
  if (aArr !== bArr) return false;
  if (aArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  let ka = 0, kb = 0;
  for (const k in a) {
    if (a[k] === undefined) continue;
    ka++;
    if (!deepEqual(a[k], b[k])) return false;
  }
  for (const k in b) if (b[k] !== undefined) kb++;
  return ka === kb;
}

/** A frame's op stream as a tree of surfaces. Surface: { items: [run | child], leafBlend }; run: { cmds (the run's ops after the clip state it
 *  starts in), leaves }; child: { cmd (the layer op), start, end (indices), clip (the parent's clip state ops), content: Surface, mask: Surface|null }. */
export function compile(commands) {
  // canvas-painter's trivialLayers: a layer with nothing to apply and no blend inside it is its content painted in place
  const trivial = new Map(), open = [];
  for (let i = 0; i < commands.length; i++) {
    const c = commands[i];
    if (c.kind === 'layer') open.push({ i, plain: c.alpha === 1 && !c.blend && !c.filters && !c.shadow && !c.mask, blendInside: false });
    else if (c.kind === 'endLayer') { const t = open.pop(); if (!t) continue; trivial.set(t.i, t.plain && !t.blendInside); if (t.blendInside && open.length) open[open.length - 1].blendInside = true; }
    else if (c.blend && open.length) open[open.length - 1].blendInside = true;
  }
  const surface = () => ({ items: [], leafBlend: false, state: [], run: null });
  const root = surface(), stack = [];
  let cur = root;
  const runOf = (s) => (s.run ??= (s.items.push({ run: true, prefix: s.state.slice(), ops: [], leaves: 0 }), s.items[s.items.length - 1]));
  const closeRun = (s) => { s.run = null; };
  for (let i = 0; i < commands.length; i++) {
    const c = commands[i];
    switch (c.kind) {
      case 'save': runOf(cur).ops.push(c); cur.state.push(c); break;
      case 'clip': runOf(cur).ops.push(c); cur.state.push(c); break;
      case 'restore': {
        runOf(cur).ops.push(c);
        let k = -1;
        for (let j = cur.state.length - 1; j >= 0; j--) if (cur.state[j].kind === 'save') { k = j; break; }
        if (k >= 0) cur.state.length = k;
        break;
      }
      case 'layer': {
        if (trivial.get(i)) { stack.push({ noop: true }); break; }
        closeRun(cur);
        const clip = [], clipOps = cur.state.slice();
        for (let j = 0; j < clipOps.length; j++) if (clipOps[j].kind !== 'save') clip.push(clipOps[j]);
        const child = { cmd: c, start: i, end: -1, clip, clipOps, content: surface(), mask: null };
        cur.items.push(child); stack.push({ parent: cur, child }); cur = child.content;
        break;
      }
      case 'mask': {
        let top = null;
        for (let j = stack.length - 1; j >= 0; j--) if (!stack[j].noop) { top = stack[j]; break; }
        if (!top) break;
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
  }
  return { root, unbalanced: stack.length > 0 };
}

/** The sub-frame of a run: its starting clip state, its ops, and restores for the saves left open (paint() starts from a clean state). */
function runCommands(prefix, ops) {
  const cmds = [...prefix, ...ops]; let depth = 0;
  for (let i = 0; i < cmds.length; i++) {
    const k = cmds[i].kind;
    if (k === 'save') depth++;
    else if (k === 'restore' && depth > 0) depth--;
  }
  for (let i = 0; i < depth; i++) cmds.push({ kind: 'restore' });
  return cmds;
}

function textFontSize(c) {
  if (Number.isFinite(c.size)) return c.size;
  if (c.font && typeof c.font === 'object' && Number.isFinite(c.font.size)) return c.font.size;
  if (typeof c.font === 'string') {
    const m = /(\d+(?:\.\d+)?)(?:px|\b)/.exec(c.font);
    if (m) return Number(m[1]) || 24;
  }
  return 24;
}

/** A conservative bound of what `ops` can paint, in device pixels [x0, y0, x1, y1) inside the W x H surface, or null when an op cannot be bounded. */
export function opsBounds(ops, scale, W, H) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, extra = 0;
  const add = (t, x, y, pad = 0) => {
    const px = t ? t[0] * x + t[2] * y + t[4] : x, py = t ? t[1] * x + t[3] * y + t[5] : y;
    if (px - pad < x0) x0 = px - pad; if (px + pad > x1) x1 = px + pad;
    if (py - pad < y0) y0 = py - pad; if (py + pad > y1) y1 = py + pad;
  };
  const box = (t, x, y, w, h, pad = 0) => { add(t, x, y, pad); add(t, x + w, y, pad); add(t, x, y + h, pad); add(t, x + w, y + h, pad); };
  const path = (t, d, pad) => {
    for (let i = 0; i < d.length;) {
      const n = [3, 3, 5, 7, 1][d[i]];
      if (!n) return false;
      for (let k = i + 1; k + 1 < i + n; k += 2) add(t, d[k], d[k + 1], pad);
      i += n;
    }
    return true;
  };
  for (let idx = 0; idx < ops.length; idx++) {
    const c = ops[idx];
    const t = c.transform ?? null, tpad = t ? Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]), 1) : 1;
    switch (c.kind) {
      case 'save': case 'restore': case 'clip': case 'mask': case 'endLayer': break;
      case 'layer':
        if (c.blend && UNBOUNDED_MODES.has(c.blend)) return null;
        if (c.shadow) extra += 3 * Math.abs(c.shadow.r) + Math.max(Math.abs(c.shadow.dx), Math.abs(c.shadow.dy));
        for (const f of c.filters ?? []) {
          if (f.f === 'blur') extra += 3 * Math.abs(f.r);
          else if (f.f === 'matrix' && f.m?.[19] !== 0) return null;
        }
        break;
      case 'text': {
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
        const size = textFontSize(c);
        const len = c.text?.length ?? 0;
        const ls = Math.abs(c.letterSpacing ?? 0) * len;
        const w = Number.isFinite(c.w) ? c.w * 1.15 + ls : len * size * 1.5 + ls;
        const asc = c.ascent ?? size, desc = c.descent ?? size * 0.4;
        box(t, c.x - size, c.y - asc - size, w + 2.5 * size, asc + desc + 2 * size);
        break;
      }
      case 'stroke': {
        if (!c.d) return null;
        const w = c.stroke?.w ?? 1, pad = (w / 2) * Math.max(c.stroke?.miter ?? 10, 1.5) * tpad + 1;
        if (!path(t, c.d, pad)) return null;
        break;
      }
      default:
        if (c.blend && UNBOUNDED_MODES.has(c.blend)) return null;
        if (c.d) { if (!path(t, c.d, 1)) return null; }
        else if (Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.w) && Number.isFinite(c.h)) box(t, c.x, c.y, c.w, c.h, 1);
        else return null;
    }
  }
  if (x0 > x1) return [0, 0, 0, 0];
  const pad = extra + 2 / scale;
  const rx0 = Math.max(0, Math.floor((x0 - pad) * scale));
  const ry0 = Math.max(0, Math.floor((y0 - pad) * scale));
  const rx1 = Math.min(W, Math.ceil((x1 + pad) * scale));
  const ry1 = Math.min(H, Math.ceil((y1 + pad) * scale));
  if (rx1 <= rx0 || ry1 <= ry0) return [0, 0, 0, 0];
  return [rx0, ry0, rx1, ry1];
}

function clipPathBoundsPx(d, scale, W, H) {
  if (!d || !d.length) return [0, 0, W, H];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < d.length;) {
    const n = [3, 3, 5, 7, 1][d[i]];
    if (!n) return [0, 0, W, H];
    for (let k = i + 1; k + 1 < i + n; k += 2) {
      const x = d[k], y = d[k + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    i += n;
  }
  if (x0 > x1) return [0, 0, 0, 0];
  const rx0 = Math.max(0, Math.floor(x0 * scale) - 2);
  const ry0 = Math.max(0, Math.floor(y0 * scale) - 2);
  const rx1 = Math.min(W, Math.ceil(x1 * scale) + 2);
  const ry1 = Math.min(H, Math.ceil(y1 * scale) + 2);
  return rx1 <= rx0 || ry1 <= ry0 ? [0, 0, 0, 0] : [rx0, ry0, rx1, ry1];
}

function rectClipPx(d, scale, W, H) {
  if (!d || d.length < 12 || d.length > 16 || d[0] !== 0) return null;
  const pts = [];
  let i = 0;
  while (i < d.length) {
    const op = d[i];
    if (op === 0) {
      if (pts.length > 0) return null;
      pts.push([d[i + 1], d[i + 2]]); i += 3;
    } else if (op === 1) {
      const x = d[i + 1], y = d[i + 2], prev = pts[pts.length - 1];
      if (Math.abs(x - prev[0]) > 1e-6 || Math.abs(y - prev[1]) > 1e-6) pts.push([x, y]);
      i += 3;
    } else if (op === 4) {
      if (i !== d.length - 1) return null;
      i += 1;
    } else {
      return null;
    }
  }
  if (pts.length === 5 && Math.abs(pts[4][0] - pts[0][0]) < 1e-6 && Math.abs(pts[4][1] - pts[0][1]) < 1e-6) pts.pop();
  if (pts.length !== 4) return null;
  let lastAxis = -1, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let k = 0; k < 4; k++) {
    const a = pts[k], b = pts[(k + 1) & 3];
    const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
    let axis = -1;
    if (dx > 1e-6 && dy < 1e-6) axis = 0;
    else if (dy > 1e-6 && dx < 1e-6) axis = 1;
    else return null;
    if (axis === lastAxis) return null;
    lastAxis = axis;
    if (a[0] < minX) minX = a[0]; if (a[0] > maxX) maxX = a[0];
    if (a[1] < minY) minY = a[1]; if (a[1] > maxY) maxY = a[1];
  }
  const snap = (v, lo, hi) => {
    if (v <= lo) return lo;
    if (v >= hi) return hi;
    const r = Math.round(v);
    return Math.abs(v - r) <= 1e-3 ? r : null;
  };
  const x0 = snap(minX * scale, 0, W), y0 = snap(minY * scale, 0, H);
  const x1 = snap(maxX * scale, 0, W), y1 = snap(maxY * scale, 0, H);
  if (x0 === null || y0 === null || x1 === null || y1 === null) return null;
  return x1 <= x0 || y1 <= y0 ? [0, 0, 0, 0] : [x0, y0, x1, y1];
}

function intersectBox(a, b) {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  return x1 <= x0 || y1 <= y0 ? [0, 0, 0, 0] : [x0, y0, x1, y1];
}
function unionBox(a, b) {
  if (!a || a[2] <= a[0] || a[3] <= a[1]) return b;
  if (!b || b[2] <= b[0] || b[3] <= b[1]) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}
function expandBoxPx(b, r, W, H) {
  if (!b || b[2] <= b[0] || b[3] <= b[1]) return [0, 0, 0, 0];
  return [Math.max(0, b[0] - r), Math.max(0, b[1] - r), Math.min(W, b[2] + r), Math.min(H, b[3] + r)];
}
function isEmptyBox(b) { return !b || b[2] <= b[0] || b[3] <= b[1]; }

function runBounds(prefix, ops, scale, W, H) {
  let b = opsBounds(ops, scale, W, H);
  if (b && isEmptyBox(b)) return b;
  b ??= [0, 0, W, H];
  let prefixDepth = 0;
  for (let i = 0; i < prefix.length; i++) if (prefix[i].kind === 'save') prefixDepth++;
  let d = prefixDepth, minDepth = prefixDepth;
  for (let i = 0; i < ops.length; i++) {
    const k = ops[i].kind;
    if (k === 'save') d++;
    else if (k === 'restore' && d > 0) { d--; if (d < minDepth) minDepth = d; }
  }
  if (minDepth > 0) {
    let curD = 0;
    for (let i = 0; i < prefix.length; i++) {
      const c = prefix[i];
      if (c.kind === 'save') curD++;
      else if (c.kind === 'clip' && curD <= minDepth) {
        b = intersectBox(b, clipPathBoundsPx(c.d, scale, W, H));
        if (isEmptyBox(b)) return b;
      }
    }
  }
  return b;
}

function analyzeClips(clips, scale, W, H) {
  let clipRect = [0, 0, W, H];
  const complex = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const r = rectClipPx(c.d, scale, W, H);
    if (r) {
      clipRect = intersectBox(clipRect, r);
    } else {
      clipRect = intersectBox(clipRect, clipPathBoundsPx(c.d, scale, W, H));
      complex.push(c);
    }
  }
  return { clipRect, complex };
}

function flattenReason(child, scale) {
  if (child.content.leafBlend || child.mask?.leafBlend) return 'a blend mode on a shape inside the layer';
  for (const f of child.cmd.filters ?? []) {
    if (f.f === 'matrix') return 'a color matrix filter';
    if (f.f === 'blur' && f.r * scale > MAX_GPU_FILTER_SIGMA) return `a blur wider than ${MAX_GPU_FILTER_SIGMA} device pixels`;
  }
  return null;
}

function surfaceHasBlend(surface) {
  for (let i = 0; i < surface.items.length; i++) {
    const it = surface.items[i];
    if (!it.run && it.cmd.blend && NAMED_BLEND(it.cmd.blend) > 0) return true;
  }
  return false;
}

/** Lifts leading full-screen solid-color rect ops from root's first run into a WebGPU render-pass clearValue (zero rasterization/upload). */
function extractRootClearColor(root, scale, W, H) {
  let clear = [0, 0, 0, 0];
  const first = root.items[0];
  if (!first || !first.run || first.prefix.length || !first.leaves) return clear;
  let cut = 0;
  while (cut < first.ops.length) {
    const c = first.ops[cut];
    if (c.kind !== 'rect' || !c.rgba || c.paint || c.transform || c.blend || c.d) break;
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.w) || !Number.isFinite(c.h)) break;
    const rx0 = Math.min(c.x, c.x + c.w), ry0 = Math.min(c.y, c.y + c.h);
    const rx1 = Math.max(c.x, c.x + c.w), ry1 = Math.max(c.y, c.y + c.h);
    if (rx0 > 0 || ry0 > 0 || rx1 * scale < W || ry1 * scale < H) break;
    const a = Math.min(1, Math.max(0, c.rgba[3]));
    const sr = clamp8(c.rgba[0]) / 255 * a, sg = clamp8(c.rgba[1]) / 255 * a, sb = clamp8(c.rgba[2]) / 255 * a;
    const inv = 1 - a;
    clear = [sr + clear[0] * inv, sg + clear[1] * inv, sb + clear[2] * inv, a + clear[3] * inv];
    cut++;
  }
  if (cut > 0) {
    first.ops = first.ops.slice(cut);
    first.leaves -= cut;
  }
  return clear;
}

/** Creates the GPU renderer, or answers why it cannot: { ok: true, renderer } | { ok: false, reason }. */
export async function createGpuRenderer({ onLost, allowFallbackAdapter = true } = {}) {
  const gpu = globalThis.navigator?.gpu;
  if (!gpu) return { ok: false, reason: 'WebGPU is not available in this browser (navigator.gpu is missing)' };
  if (typeof OffscreenCanvas === 'undefined') return { ok: false, reason: 'OffscreenCanvas is not available in this browser' };
  let adapter, device;
  try { adapter = await gpu.requestAdapter(); } catch (e) { return { ok: false, reason: `the WebGPU adapter request failed (${e?.message ?? e})` }; }
  if (!adapter) return { ok: false, reason: 'the browser offers no WebGPU adapter' };
  const info = adapter.info ?? {};
  const fallbackAdapter = !!(info.isFallbackAdapter ?? adapter.isFallbackAdapter);
  if (fallbackAdapter && !allowFallbackAdapter) {
    return { ok: false, reason: 'only a software fallback WebGPU adapter is available' };
  }
  try { device = await adapter.requestDevice(); } catch (e) { return { ok: false, reason: `the WebGPU device request failed (${e?.message ?? e})` }; }
  const adapterName = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unnamed adapter';
  const format = gpu.getPreferredCanvasFormat();
  const maxTexDim = Math.min(8192, device.limits?.maxTextureDimension2D ?? 8192);
  const r = { device, format, adapterName, fallbackAdapter, lost: null, error: null };
  device.lost.then((l) => { r.lost = `the WebGPU device was lost (${l.reason ?? 'unknown'}${l.message ? `: ${l.message}` : ''})`; onLost?.(r.lost); });
  device.addEventListener?.('uncapturederror', (e) => { r.error ??= `WebGPU error: ${e.error?.message ?? e.error}`; });

  const module = device.createShaderModule({ code: WGSL });
  const tex = (sampleType) => ({ visibility: GPUShaderStage.FRAGMENT, texture: { sampleType } });
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, ...tex('float') },
      { binding: 2, ...tex('float') },
      { binding: 3, ...tex('float') },
    ],
  });
  const plLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipe = (entryPoint, blend, fmt = IFMT) => device.createRenderPipeline({
    layout: plLayout,
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint, targets: [{ format: fmt, ...(blend ? { blend } : {}) }] },
    primitive: { topology: 'triangle-list' },
  });
  const overBlend = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  };
  const P = {
    over: pipe('fs_over', overBlend, IFMT),
    overPresent: pipe('fs_over', overBlend, format),
    shadowOver: pipe('fs_shadow_over', overBlend, IFMT),
    shadowOverPresent: pipe('fs_shadow_over', overBlend, format),
    blend: pipe('fs_blend', null, IFMT),
    mask: pipe('fs_mask', null, IFMT),
    blur: pipe('fs_blur', null, IFMT),
    shadow: pipe('fs_shadow', null, IFMT),
    present: pipe('fs_copy', null, format),
  };

  const blurModule = device.createShaderModule({ code: BLUR_WGSL });
  const shadowBlurModule = device.createShaderModule({ code: SHADOW_BLUR_WGSL });
  const downsampleModule = device.createShaderModule({ code: DOWNSAMPLE_WGSL });
  const blurLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: IFMT } },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
    ],
  });
  const blurPlLayout = device.createPipelineLayout({ bindGroupLayouts: [blurLayout] });
  const blurPipe = device.createComputePipeline({ layout: blurPlLayout, compute: { module: blurModule, entryPoint: 'cs_blur' } });
  const shadowBlurPipe = device.createComputePipeline({ layout: blurPlLayout, compute: { module: shadowBlurModule, entryPoint: 'cs_blur_alpha' } });

  const dsLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: IFMT } },
    ],
  });
  const dsPipe = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [dsLayout] }),
    compute: { module: downsampleModule, entryPoint: 'cs_downsample_alpha' },
  });

  // a compile error is a creation failure: said by name, the CPU path draws
  const bad = [
    ...((await module.getCompilationInfo?.())?.messages ?? []),
    ...((await blurModule.getCompilationInfo?.())?.messages ?? []),
    ...((await shadowBlurModule.getCompilationInfo?.())?.messages ?? []),
    ...((await downsampleModule.getCompilationInfo?.())?.messages ?? []),
  ].find((m) => m.type === 'error');
  if (bad) { device.destroy(); return { ok: false, reason: `the GPU renderer's shader did not compile (${bad.message})` }; }

  const USAGE = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.STORAGE_BINDING;
  const dummyTex = device.createTexture({ size: [1, 1], format: IFMT, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const dummyView = dummyTex.createView();
  const dummySurf = { tex: dummyTex, view: dummyView, x: 0, y: 0, w: 0, h: 0, ox: 0, oy: 0, tw: 1, th: 1, scale: 1 };

  let W = 0, H = 0, lastScale = 0, present = null, pctx = null;
  let atlasCanvas = null, atlasCtx = null;
  const atlasTexes = [];   // reusable GPU atlas textures per page index (never churned through pool)

  // Bucketed texture pool: key "tw x th" -> array of { tex, view, tw, th, bytes }
  const pool = new Map();
  let poolBytes = 0;
  const allTemp = new Set();
  const dirtyInEnc = new Set();
  let dirtyBytes = 0;

  // Run rasterization cache: hashKey -> { surf, cmds, frame, bytes, blurs: Map<string, surf> }
  const cache = new Map();
  let cacheBytes = 0, seen = new Set(), seenNow = new Set(), frameNo = 0, generation = 0;
  const weightCache = new Map();

  // Staged uniform buffers (one writeBuffer per flush)
  const UBUF = 256 * 1024;
  const uStage = new ArrayBuffer(UBUF);
  const uF32 = new Float32Array(uStage), uU32 = new Uint32Array(uStage), uI32 = new Int32Array(uStage);
  let ubuf = device.createBuffer({ size: UBUF, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let uoff = 0, uFlushed = 0;

  const BUBUF = 64 * 1024;
  const buStage = new ArrayBuffer(BUBUF);
  const buI32 = new Int32Array(buStage), buU32 = new Uint32Array(buStage);
  let bubuf = device.createBuffer({ size: BUBUF, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let buoff = 0, buFlushed = 0;

  const retiredBuffers = [];
  const retiredTextures = [];
  let enc = null;
  const stats = { frames: 0, cpuFrames: 0, cpuFrameReasons: {}, runs: 0, rasterized: 0, cacheHits: 0, layersGpu: 0, layersFlattened: 0, flattenReasons: {}, blurs: 0, shadows: 0, masks: 0, blends: 0, uploads: 0, submits: 0 };

  function destroyCacheEntry(e) {
    retiredTextures.push(e.surf.tex);
    if (e.blurs) for (const b of e.blurs.values()) retiredTextures.push(b.tex);
  }
  function clearPool() {
    for (const list of pool.values()) for (const e of list) e.tex.destroy();
    pool.clear(); poolBytes = 0;
    for (const e of allTemp) e.tex.destroy();
    allTemp.clear();
    dirtyInEnc.clear(); dirtyBytes = 0;
  }
  function clearCache() {
    for (const e of cache.values()) {
      e.surf.tex.destroy();
      if (e.blurs) for (const b of e.blurs.values()) b.tex.destroy();
    }
    cache.clear(); cacheBytes = 0; seen.clear();
  }
  function clearAtlasTexes() {
    for (let i = 0; i < atlasTexes.length; i++) atlasTexes[i].tex.destroy();
    atlasTexes.length = 0;
  }
  function getAtlasTex(pageIdx, w, h) {
    let a = atlasTexes[pageIdx];
    if (a && a.tw >= w && a.th >= h) return a;
    const tw = Math.min(maxTexDim, Math.max(w, a?.tw ?? 0));
    const th = Math.min(maxTexDim, Math.max(h, a?.th ?? 0));
    if (a) retiredTextures.push(a.tex);
    const tex = device.createTexture({ size: [tw, th], format: IFMT, usage: USAGE });
    a = { tex, view: tex.createView(), x: 0, y: 0, w, h, ox: 0, oy: 0, tw, th, scale: 1 };
    atlasTexes[pageIdx] = a;
    return a;
  }
  function resize(w, h, scale) {
    if (w !== W || h !== H) {
      W = w; H = h; lastScale = scale;
      clearPool(); clearCache(); clearAtlasTexes();
      present = new OffscreenCanvas(w, h); pctx = present.getContext('webgpu');
      pctx.configure({ device, format, alphaMode: 'premultiplied', usage: GPUTextureUsage.RENDER_ATTACHMENT });
      if (!atlasCanvas || atlasCanvas.width < w || atlasCanvas.height < h) {
        atlasCanvas = new OffscreenCanvas(Math.max(w, atlasCanvas?.width ?? 0), Math.max(h, atlasCanvas?.height ?? 0));
        atlasCtx = atlasCanvas.getContext('2d');
      }
    } else if (scale !== lastScale) {
      lastScale = scale;
      clearCache();
    }
  }
  function ensureAtlasCanvas(w, h) {
    if (atlasCanvas && atlasCanvas.width >= w && atlasCanvas.height >= h) return;
    const nw = Math.min(maxTexDim, Math.max(w, atlasCanvas?.width ?? 0));
    const nh = Math.min(maxTexDim, Math.max(h, atlasCanvas?.height ?? 0));
    atlasCanvas = new OffscreenCanvas(nw, nh);
    atlasCtx = atlasCanvas.getContext('2d');
  }

  function flushUniforms() {
    if (uoff > uFlushed) { device.queue.writeBuffer(ubuf, uFlushed, uStage, uFlushed, uoff - uFlushed); uFlushed = uoff; }
    if (buoff > buFlushed) { device.queue.writeBuffer(bubuf, buFlushed, buStage, buFlushed, buoff - buFlushed); buFlushed = buoff; }
  }
  function flush(reopen = true) {
    flushUniforms();
    if (enc) { device.queue.submit([enc.finish()]); stats.submits++; }
    dirtyInEnc.clear(); dirtyBytes = 0;
    enc = reopen ? device.createCommandEncoder() : null;
  }
  function markDirty(surf) {
    if (!surf || surf.tex === dummyTex) return;
    if (!dirtyInEnc.has(surf.tex)) {
      dirtyInEnc.add(surf.tex);
      dirtyBytes += surf.tw * surf.th * 4;
    }
  }

  function acquire(x, y, w, h, forUpload = false, maxW = W, maxH = H) {
    const tw = bucketDim(w, maxW), th = bucketDim(h, maxH);
    const k = `${tw}x${th}`;
    const list = pool.get(k);
    let entry = null;
    if (list && list.length) {
      if (!forUpload) {
        entry = list.pop();
        poolBytes -= entry.bytes;
      } else {
        for (let i = list.length - 1; i >= 0; i--) {
          if (!dirtyInEnc.has(list[i].tex)) {
            entry = list.splice(i, 1)[0];
            poolBytes -= entry.bytes;
            break;
          }
        }
        if (!entry && dirtyBytes > DIRTY_FLUSH_BYTES) {
          flush(true);
          entry = list.pop();
          poolBytes -= entry.bytes;
        }
      }
    }
    if (!entry) {
      const tex = device.createTexture({ size: [tw, th], format: IFMT, usage: USAGE });
      entry = { tex, view: tex.createView(), tw, th, bytes: tw * th * 4 };
    }
    allTemp.add(entry);
    return { tex: entry.tex, view: entry.view, x, y, w, h, ox: 0, oy: 0, tw, th, scale: 1, _entry: entry };
  }
  function release(surf) {
    const entry = surf?._entry;
    if (!entry || !allTemp.has(entry)) return;
    allTemp.delete(entry);
    if (poolBytes + entry.bytes > POOL_MAX_BYTES) {
      retiredTextures.push(entry.tex);
      return;
    }
    const k = `${entry.tw}x${entry.th}`;
    let list = pool.get(k);
    if (!list) { list = []; pool.set(k, list); }
    list.push(entry);
    poolBytes += entry.bytes;
  }

  function writeUniform(dstOriginX, dstOriginY, dstTexW, dstTexH, drawRect, a, b, c, o) {
    if (uoff + 256 > UBUF) {
      flush(true);
      retiredBuffers.push(ubuf);
      ubuf = device.createBuffer({ size: UBUF, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      uoff = 0; uFlushed = 0;
    }
    const off = uoff;
    const base = off >> 2;
    uoff += 256;
    const col = o.color;
    if (col) { uF32[base] = col[0]; uF32[base + 1] = col[1]; uF32[base + 2] = col[2]; uF32[base + 3] = col[3]; }
    else { uF32[base] = 0; uF32[base + 1] = 0; uF32[base + 2] = 0; uF32[base + 3] = 0; }
    uF32[base + 4] = drawRect[0]; uF32[base + 5] = drawRect[1]; uF32[base + 6] = drawRect[2]; uF32[base + 7] = drawRect[3];
    uF32[base + 8] = dstOriginX; uF32[base + 9] = dstOriginY; uF32[base + 10] = dstTexW; uF32[base + 11] = dstTexH;
    const sa = a ?? dummySurf, sb = b ?? dummySurf, sc = c ?? dummySurf;
    uI32[base + 12] = sa.x; uI32[base + 13] = sa.y; uI32[base + 14] = sa.w; uI32[base + 15] = sa.h;
    uI32[base + 16] = sb.x; uI32[base + 17] = sb.y; uI32[base + 18] = sb.w; uI32[base + 19] = sb.h;
    uI32[base + 20] = sc.x; uI32[base + 21] = sc.y; uI32[base + 22] = sc.w; uI32[base + 23] = sc.h;
    const cr = o.clipRect;
    if (cr) { uI32[base + 24] = cr[0]; uI32[base + 25] = cr[1]; uI32[base + 26] = cr[2]; uI32[base + 27] = cr[3]; }
    else { uI32[base + 24] = 0; uI32[base + 25] = 0; uI32[base + 26] = W; uI32[base + 27] = H; }
    uI32[base + 28] = sa.ox ?? 0; uI32[base + 29] = sa.oy ?? 0;
    uI32[base + 30] = sb.ox ?? 0; uI32[base + 31] = sb.oy ?? 0;
    uI32[base + 32] = sc.ox ?? 0; uI32[base + 33] = sc.oy ?? 0;
    uI32[base + 34] = o.dir ? o.dir[0] : 0; uI32[base + 35] = o.dir ? o.dir[1] : 0;
    uF32[base + 36] = o.alpha ?? 1;
    uU32[base + 37] = o.mode ?? 0;
    uU32[base + 38] = c ? 1 : 0;
    uU32[base + 39] = o.inverse ? 1 : 0;
    uF32[base + 40] = o.sigma ?? 0;
    uI32[base + 41] = o.radius ?? 0;
    uF32[base + 42] = o.off ? o.off[0] : 0;
    uF32[base + 43] = o.off ? o.off[1] : 0;
    uF32[base + 44] = 1 / (sb.scale ?? 1);
    uF32[base + 45] = 0; uF32[base + 46] = 0; uF32[base + 47] = 0;
    return off;
  }

  function bindGroup(off, a, b, c) {
    markDirty(a); markDirty(b); markDirty(c);
    return device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: ubuf, offset: off, size: 192 } },
        { binding: 1, resource: (a ?? dummySurf).view },
        { binding: 2, resource: (b ?? dummySurf).view },
        { binding: 3, resource: (c ?? dummySurf).view },
      ],
    });
  }

  function singlePass(pipeline, target, { a, b, c, drawRect, load = false, ...o } = {}) {
    markDirty(target);
    const dr = drawRect ?? [0, 0, target.w, target.h];
    const off = writeUniform(target.x, target.y, target.tw, target.th, dr, a, b, c, o);
    const bg = bindGroup(off, a, b, c);
    const p = enc.beginRenderPass({
      colorAttachments: [{ view: target.view, loadOp: load ? 'load' : 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store' }],
    });
    p.setPipeline(pipeline); p.setBindGroup(0, bg); p.draw(6); p.end();
  }

  function getBlurWeights(sigma, radius) {
    const key = `${sigma.toFixed(4)}|${radius}`;
    let wb = weightCache.get(key);
    if (wb) return wb;
    const w = new Float32Array(2 * radius + 1);
    let sum = 0;
    const inv2s2 = -0.5 / (sigma * sigma);
    for (let k = -radius; k <= radius; k++) sum += (w[k + radius] = Math.exp(k * k * inv2s2));
    for (let k = 0; k < w.length; k++) w[k] /= sum;
    wb = device.createBuffer({ size: Math.max(16, w.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(wb, 0, w);
    if (weightCache.size >= 48) {
      const firstKey = weightCache.keys().next().value;
      weightCache.get(firstKey).destroy();
      weightCache.delete(firstKey);
    }
    weightCache.set(key, wb);
    return wb;
  }

  function allocBlurUniform() {
    if (buoff + 256 > BUBUF) {
      flush(true);
      retiredBuffers.push(bubuf);
      bubuf = device.createBuffer({ size: BUBUF, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      buoff = 0; buFlushed = 0;
    }
    const off = buoff;
    buoff += 256;
    return off;
  }
  function writeBlurUniform(srcLen, radius, vertical, dstLen, srcDelta, srcOffX, srcOffY) {
    const off = allocBlurUniform();
    const base = off >> 2;
    buI32[base] = srcLen;
    buI32[base + 1] = radius;
    buU32[base + 2] = vertical;
    buI32[base + 3] = dstLen;
    buI32[base + 4] = srcDelta;
    buI32[base + 5] = srcOffX;
    buI32[base + 6] = srcOffY;
    buI32[base + 7] = 0;
    return off;
  }
  function writeDownsampleUniform(sw, sh, sox, soy, shiftX, shiftY, dw, dh, k) {
    const off = allocBlurUniform();
    const base = off >> 2;
    buI32[base] = sw; buI32[base + 1] = sh; buI32[base + 2] = sox; buI32[base + 3] = soy;
    buI32[base + 4] = shiftX; buI32[base + 5] = shiftY; buI32[base + 6] = dw; buI32[base + 7] = dh;
    buI32[base + 8] = k; buI32[base + 9] = 0; buI32[base + 10] = 0; buI32[base + 11] = 0;
    return off;
  }

  /** Blurs bounded surface `s`. When `alphaOnly` is true (drop shadows), uses scalar alpha-only compute + 2x/4x downsampling for wide sigmas.
   *  When `s` belongs to a cached run (`s._cacheEntry`), caches the blurred texture on that entry so warm frames skip blurring completely. */
  function blur(s, sigma, alphaOnly = false) {
    const cacheEntry = s._cacheEntry;
    const bKey = cacheEntry ? `${sigma.toFixed(4)}|${alphaOnly ? 1 : 0}` : null;
    if (cacheEntry) {
      const cached = cacheEntry.blurs.get(bKey);
      if (cached) return { surf: cached, temp: false };
    }

    const k = alphaOnly ? (sigma >= 18 ? 4 : sigma >= 8 ? 2 : 1) : 1;
    let src = s, dsTemp = null;
    let gridX0 = s.x, gridY0 = s.y, gridX1 = s.x + s.w, gridY1 = s.y + s.h;
    let gridMaxW = W, gridMaxH = H;
    let effSigma = sigma;

    if (k > 1) {
      const ax0 = Math.floor(s.x / k) * k, ay0 = Math.floor(s.y / k) * k;
      const ax1 = Math.ceil((s.x + s.w) / k) * k, ay1 = Math.ceil((s.y + s.h) / k) * k;
      const dw = (ax1 - ax0) / k, dh = (ay1 - ay0) / k;
      if (dw <= 0 || dh <= 0) return null;
      const ds = acquire(ax0, ay0, dw, dh);
      markDirty(s); markDirty(ds);
      const uD = writeDownsampleUniform(s.w, s.h, s.ox ?? 0, s.oy ?? 0, ax0 - s.x, ay0 - s.y, dw, dh, k);
      const bgD = device.createBindGroup({
        layout: dsLayout,
        entries: [
          { binding: 0, resource: { buffer: bubuf, offset: uD, size: 48 } },
          { binding: 1, resource: s.view },
          { binding: 2, resource: ds.view },
        ],
      });
      const cpD = enc.beginComputePass();
      cpD.setPipeline(dsPipe); cpD.setBindGroup(0, bgD);
      cpD.dispatchWorkgroups(Math.ceil(dw / 16), Math.ceil(dh / 16));
      cpD.end();
      src = ds; dsTemp = ds;
      gridX0 = ax0 / k; gridY0 = ay0 / k; gridX1 = ax1 / k; gridY1 = ay1 / k;
      gridMaxW = Math.ceil(W / k); gridMaxH = Math.ceil(H / k);
      // Compensate for k x k box-filter + bilinear upsampling variance
      effSigma = Math.sqrt(Math.max(0.25, sigma * sigma - (k * k - 1) / 6)) / k;
    }

    const radius = Math.ceil(3 * effSigma);
    const gx0 = Math.max(0, gridX0 - radius), gx1 = Math.min(gridMaxW, gridX1 + radius);
    const gy0 = gridY0, gy1 = gridY1;
    const vy0 = Math.max(0, gridY0 - radius), vy1 = Math.min(gridMaxH, gridY1 + radius);
    const hw = gx1 - gx0, hh = gy1 - gy0, vh = vy1 - vy0;
    if (hw <= 0 || hh <= 0 || vh <= 0) { if (dsTemp) release(dsTemp); return null; }

    const persist = !!cacheEntry;
    const h = acquire(gx0 * k, gy0 * k, hw, hh);
    let v;
    if (persist) {
      const tex = device.createTexture({ size: [hw, vh], format: IFMT, usage: USAGE });
      v = { tex, view: tex.createView(), x: gx0 * k, y: vy0 * k, w: hw, h: vh, ox: 0, oy: 0, tw: hw, th: vh, scale: k };
    } else {
      v = acquire(gx0 * k, vy0 * k, hw, vh);
      v.scale = k;
    }

    if (radius > R_MAX) {
      // Fallback fragment blur (only reached if k=1 and radius > 384, i.e., sigma > 128 on full-res)
      singlePass(P.blur, h, { a: src, sigma: effSigma, radius, dir: [1, 0] });
      singlePass(P.blur, v, { a: h, sigma: effSigma, radius, dir: [0, 1] });
    } else {
      const wb = getBlurWeights(effSigma, radius);
      markDirty(src); markDirty(h); markDirty(v);
      const pipeToUse = alphaOnly ? shadowBlurPipe : blurPipe;
      const uH = writeBlurUniform(src.w, radius, 0, hw, gx0 - gridX0, src.ox ?? 0, src.oy ?? 0);
      const bgH = device.createBindGroup({
        layout: blurLayout,
        entries: [
          { binding: 0, resource: { buffer: bubuf, offset: uH, size: 32 } },
          { binding: 1, resource: src.view },
          { binding: 2, resource: h.view },
          { binding: 3, resource: { buffer: wb } },
        ],
      });
      const uV = writeBlurUniform(hh, radius, 1, vh, vy0 - gy0, 0, 0);
      const bgV = device.createBindGroup({
        layout: blurLayout,
        entries: [
          { binding: 0, resource: { buffer: bubuf, offset: uV, size: 32 } },
          { binding: 1, resource: h.view },
          { binding: 2, resource: v.view },
          { binding: 3, resource: { buffer: wb } },
        ],
      });
      const cp = enc.beginComputePass();
      cp.setPipeline(pipeToUse);
      cp.setBindGroup(0, bgH);
      cp.dispatchWorkgroups(Math.ceil(hw / 256), hh);
      cp.setBindGroup(0, bgV);
      cp.dispatchWorkgroups(Math.ceil(vh / 256), hw);
      cp.end();
    }
    release(h);
    if (dsTemp) release(dsTemp);

    if (persist) {
      const bytes = hw * vh * 4;
      cacheEntry.blurs.set(bKey, v);
      cacheEntry.bytes += bytes;
      cacheBytes += bytes;
      return { surf: v, temp: false };
    }
    return { surf: v, temp: true };
  }

  // ---- Per-frame atlas planner: collects all uncached runs/coverages/flattened layers, shelf-packs them into 1 OffscreenCanvas, and uploads ONCE.
  const skipped = [];
  let scaleNow = 1;
  let commandsNow = null;
  let frameRasters = null;   // Map<key, { surf, temp: false }>
  let frameAtlases = [];     // pooled atlas textures released at end of frame

  function planRaster(cmds, box, pendingMap, pendingList) {
    if (isEmptyBox(box)) return null;
    const key = hashOps(generation, scaleNow, box, cmds);
    seenNow.add(key);
    const hit = cache.get(key);
    if (hit && deepEqual(hit.cmds, cmds)) {
      hit.frame = frameNo;
      if (!frameRasters.has(key)) {
        stats.cacheHits++;
        frameRasters.set(key, { surf: hit.surf, temp: false });
      }
      return key;
    }
    if (!pendingMap.has(key)) {
      const job = { key, cmds, box, bw: box[2] - box[0], bh: box[3] - box[1], keep: seen.has(key), hit };
      pendingMap.set(key, job);
      pendingList.push(job);
    }
    return key;
  }

  /** Walks the compiled surface tree to pre-plan all rasterization jobs for this frame. */
  function collectSurfaceJobs(surface, pendingMap, pendingList) {
    for (let i = 0; i < surface.items.length; i++) {
      const item = surface.items[i];
      if (item.run) {
        if (!item.leaves) continue;
        const box = runBounds(item.prefix, item.ops, scaleNow, W, H);
        const cmds = runCommands(item.prefix, item.ops);
        item._rKey = planRaster(cmds, box, pendingMap, pendingList);
        continue;
      }
      // Layer child
      const c0 = item.cmd;
      const why = flattenReason(item, scaleNow);
      const inner = commandsNow.slice(item.start + 1, item.end);
      item._why = why;
      const { clipRect, complex } = analyzeClips(item.clip, scaleNow, W, H);
      item._clipRect = clipRect;
      item._complex = complex;
      let mode = c0.blend ? NAMED_BLEND(c0.blend) : 0;
      if (mode === null) { if (!skipped.includes(`blend mode ${c0.blend}`)) skipped.push(`blend mode ${c0.blend}`); mode = 0; }
      item._mode = mode;

      if (why) {
        const { alpha, blend, shadow, ...rest } = c0;
        const flatCmds = [{ ...rest, alpha: 1 }, ...inner, { kind: 'endLayer' }];
        const box = opsBounds(flatCmds, scaleNow, W, H) ?? [0, 0, W, H];
        item._flatKey = planRaster(flatCmds, box, pendingMap, pendingList);
      } else {
        collectSurfaceJobs(item.content, pendingMap, pendingList);
        if (item.mask) collectSurfaceJobs(item.mask, pendingMap, pendingList);
      }

      if (complex.length && !isEmptyBox(clipRect)) {
        let covNeed;
        if (UNBOUNDED_MODES.has(mode)) {
          covNeed = clipRect;
        } else {
          let b = opsBounds(inner, scaleNow, W, H) ?? [0, 0, W, H];
          for (const f of c0.filters ?? []) if (f.f === 'blur' && f.r > 0) b = expandBoxPx(b, Math.ceil(3 * f.r * scaleNow) + 2, W, H);
          if (c0.shadow && !isEmptyBox(b)) {
            const sh = c0.shadow;
            const sr = Math.ceil(3 * sh.r * scaleNow) + 6;
            const dx = sh.dx * scaleNow, dy = sh.dy * scaleNow;
            const shB = [
              Math.max(0, Math.floor(b[0] + dx - sr)),
              Math.max(0, Math.floor(b[1] + dy - sr)),
              Math.min(W, Math.ceil(b[2] + dx + sr)),
              Math.min(H, Math.ceil(b[3] + dy + sr)),
            ];
            b = unionBox(b, shB);
          }
          covNeed = intersectBox(b, clipRect);
        }
        if (!isEmptyBox(covNeed)) {
          const covCmds = [{ kind: 'save' }, ...complex, { kind: 'rect', x: -1e5, y: -1e5, w: 2e5, h: 2e5, rgba: [1, 1, 1, 1] }, { kind: 'restore' }];
          item._covKey = planRaster(covCmds, covNeed, pendingMap, pendingList);
        } else {
          item._covKey = null;
        }
      } else {
        item._covKey = null;
      }
    }
  }

  /** Column-packs all pending rasterization jobs into reusable 2D atlas page(s), painting all of them before a single GPU upload per page. */
  function rasterizePlanned(pendingList) {
    if (!pendingList.length) return;
    // Sort widest first (then tallest) so full-screen runs take column 0 and small cards stack tightly into narrow columns
    pendingList.sort((a, b) => (b.bw - a.bw) || (b.bh - a.bh));
    const maxPageW = maxTexDim;
    const maxPageH = Math.min(maxTexDim, Math.max(H, 2048));

    let idx = 0, pageIdx = 0;
    while (idx < pendingList.length) {
      const pageJobs = [];
      let curX = 0, curY = 0, colW = 0, usedW = 0, usedH = 0;
      while (idx < pendingList.length) {
        const j = pendingList[idx];
        if (curY > 0 && curY + j.bh > maxPageH) {
          curX += colW; curY = 0; colW = 0;
        }
        if (curX + j.bw > maxPageW && pageJobs.length > 0) break;
        j.ax = curX; j.ay = curY;
        pageJobs.push(j);
        curY += j.bh;
        if (j.bw > colW) colW = j.bw;
        if (curX + colW > usedW) usedW = curX + colW;
        if (curY > usedH) usedH = curY;
        idx++;
      }

      ensureAtlasCanvas(usedW, usedH);
      atlasCtx.setTransform(1, 0, 0, 1, 0, 0);
      atlasCtx.clearRect(0, 0, usedW, usedH);
      for (let i = 0; i < pageJobs.length; i++) {
        const j = pageJobs[i];
        const [x0, y0] = j.box;
        const sk = paint(atlasCtx, { commands: j.cmds }, scaleNow, {
          originX: j.ax - x0,
          originY: j.ay - y0,
          clear: false,
          clipRect: [j.ax, j.ay, j.bw, j.bh],
          surfaceW: W,
          surfaceH: H,
        });
        for (let s = 0; s < sk.length; s++) if (!skipped.includes(sk[s])) skipped.push(sk[s]);
        stats.rasterized++;
      }

      // Single Skia -> WebGPU upload for the entire atlas page into a reusable persistent atlas texture!
      const atlasSurf = getAtlasTex(pageIdx++, usedW, usedH);
      if (dirtyInEnc.has(atlasSurf.tex)) flush(true);
      device.queue.copyExternalImageToTexture(
        { source: atlasCanvas, origin: [0, 0] },
        { texture: atlasSurf.tex, premultipliedAlpha: true },
        [usedW, usedH],
      );
      stats.uploads++;

      for (let i = 0; i < pageJobs.length; i++) {
        const j = pageJobs[i];
        const [x0, y0] = j.box;
        if (j.keep) {
          const cTex = device.createTexture({ size: [j.bw, j.bh], format: IFMT, usage: USAGE });
          enc.copyTextureToTexture(
            { texture: atlasSurf.tex, origin: [j.ax, j.ay] },
            { texture: cTex, origin: [0, 0] },
            [j.bw, j.bh],
          );
          markDirty(atlasSurf);
          const entry = { surf: null, cmds: j.cmds, frame: frameNo, bytes: j.bw * j.bh * 4, blurs: new Map() };
          const cSurf = { tex: cTex, view: cTex.createView(), x: x0, y: y0, w: j.bw, h: j.bh, ox: 0, oy: 0, tw: j.bw, th: j.bh, scale: 1, _cacheEntry: entry };
          entry.surf = cSurf;
          if (j.hit) { destroyCacheEntry(j.hit); cacheBytes -= j.hit.bytes; }
          cache.set(j.key, entry);
          cacheBytes += entry.bytes;
          frameRasters.set(j.key, { surf: cSurf, temp: false });
        } else {
          // Reference sub-rect directly inside the frame atlas with zero GPU copy!
          const subSurf = { tex: atlasSurf.tex, view: atlasSurf.view, x: x0, y: y0, w: j.bw, h: j.bh, ox: j.ax, oy: j.ay, tw: atlasSurf.tw, th: atlasSurf.th, scale: 1 };
          frameRasters.set(j.key, { surf: subSurf, temp: false });
        }
      }
    }
  }

  /** The layer's image before its shadow, opacity and blend: its content, masked, filtered. Returns { surf, temp } or null if empty. */
  function layerSource(child) {
    if (child._why) {
      stats.layersFlattened++; stats.flattenReasons[child._why] = (stats.flattenReasons[child._why] ?? 0) + 1;
      return child._flatKey ? (frameRasters.get(child._flatKey) ?? null) : null;
    }
    stats.layersGpu++;
    let cur = drawSurface(child.content);
    if (!cur) return null;
    if (child.mask) {
      const m = drawSurface(child.mask);
      stats.masks++;
      if (!m) {
        if (child.cmd.maskInverse) return cur;
        if (cur.temp) release(cur.surf);
        return null;
      }
      const inv = !!child.cmd.maskInverse;
      const tBox = [cur.surf.x, cur.surf.y, cur.surf.x + cur.surf.w, cur.surf.y + cur.surf.h];
      const mBox = [m.surf.x, m.surf.y, m.surf.x + m.surf.w, m.surf.y + m.surf.h];
      const outBox = inv ? tBox : intersectBox(tBox, mBox);
      if (isEmptyBox(outBox)) {
        if (cur.temp) release(cur.surf);
        if (m.temp) release(m.surf);
        return null;
      }
      const o = acquire(outBox[0], outBox[1], outBox[2] - outBox[0], outBox[3] - outBox[1]);
      singlePass(P.mask, o, { a: cur.surf, b: m.surf, inverse: inv });
      if (cur.temp) release(cur.surf);
      if (m.temp) release(m.surf);
      cur = { surf: o, temp: true };
    }
    for (const f of child.cmd.filters ?? []) {
      if (f.f !== 'blur') continue;
      if (f.opaque && !skipped.includes('blur with normalized (opaque) edges')) skipped.push('blur with normalized (opaque) edges');
      const sigma = f.r * scaleNow;
      if (sigma <= 0) continue;
      const res = blur(cur.surf, sigma, false);
      if (cur.temp) release(cur.surf);
      stats.blurs++;
      if (!res) return null;
      cur = res;
    }
    return cur;
  }

  /** Renders a batch of source-over draws into `target` in ONE single WebGPU render pass (eliminating TBDR tile reloads). */
  function flushBatch(target, batch, isSwapchain, loadExisting, clearValue = [0, 0, 0, 0]) {
    if (!batch.length && loadExisting) return;
    if (!isSwapchain) markDirty(target);
    const overP = isSwapchain ? P.overPresent : P.over;
    const shadowOverP = isSwapchain ? P.shadowOverPresent : P.shadowOver;
    const tx = target.x, ty = target.y, ttw = target.tw, tth = target.th;
    const tBox = [tx, ty, tx + target.w, ty + target.h];
    const calls = [];
    for (let i = 0; i < batch.length; i++) {
      const d = batch[i];
      const box = intersectBox(d.screenBox, tBox);
      if (isEmptyBox(box)) continue;
      const dr = [box[0] - tx, box[1] - ty, box[2] - tx, box[3] - ty];
      if (d.kind === 'over') {
        const off = writeUniform(tx, ty, ttw, tth, dr, d.a, null, d.cov, { alpha: d.alpha, clipRect: d.clipRect });
        calls.push({ pipe: overP, bg: bindGroup(off, d.a, null, d.cov) });
      } else {
        const off = writeUniform(tx, ty, ttw, tth, dr, null, d.b, d.cov, { color: d.color, off: d.off, alpha: d.alpha, clipRect: d.clipRect });
        calls.push({ pipe: shadowOverP, bg: bindGroup(off, null, d.b, d.cov) });
      }
    }
    if (calls.length || !loadExisting) {
      const p = enc.beginRenderPass({
        colorAttachments: [{ view: target.view, loadOp: loadExisting ? 'load' : 'clear', clearValue, storeOp: 'store' }],
      });
      let lastPipe = null;
      for (let i = 0; i < calls.length; i++) {
        const c = calls[i];
        if (c.pipe !== lastPipe) { p.setPipeline(c.pipe); lastPipe = c.pipe; }
        p.setBindGroup(0, c.bg);
        p.draw(6);
      }
      p.end();
    }
    for (let i = 0; i < batch.length; i++) {
      const rel = batch[i].release;
      if (rel) for (let j = 0; j < rel.length; j++) release(rel[j]);
    }
    batch.length = 0;
  }

  function shadowScreenBox(blurred, off) {
    const k = blurred.scale ?? 1;
    return [
      Math.max(0, Math.floor(blurred.x + off[0] - k)),
      Math.max(0, Math.floor(blurred.y + off[1] - k)),
      Math.min(W, Math.ceil(blurred.x + blurred.w * k + off[0] + k)),
      Math.min(H, Math.ceil(blurred.y + blurred.h * k + off[1] + k)),
    ];
  }

  /** Renders a surface to a newly acquired bounded texture, or directly onto `swapchainTarget` when provided. */
  function drawSurface(surface, swapchainTarget = null, clearColor = null) {
    const hasClear = clearColor && clearColor[3] > 0;
    // Fast path for single-run sub-surfaces (almost every layer in real SwiftUI apps): return run texture directly with zero copy!
    if (!swapchainTarget && !hasClear) {
      let activeRun = null, count = 0;
      for (let i = 0; i < surface.items.length; i++) {
        const it = surface.items[i];
        if (it.run) { if (!it.leaves) continue; activeRun = it; count++; }
        else count++;
      }
      if (count === 0) return null;
      if (count === 1 && activeRun) {
        stats.runs++;
        return activeRun._rKey ? (frameRasters.get(activeRun._rKey) ?? null) : null;
      }
    }

    const isSwap = !!swapchainTarget;
    const initClear = clearColor ?? [0, 0, 0, 0];
    let target = swapchainTarget;
    let targetInitialized = false;
    const batch = [];
    let batchBounds = hasClear ? [0, 0, W, H] : null;

    const ensureTarget = (neededBox) => {
      if (target) return;
      const b = neededBox ?? [0, 0, W, H];
      target = acquire(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    };
    const pushOver = (entry) => {
      batch.push(entry);
      if (!isSwap) batchBounds = unionBox(batchBounds, entry.screenBox);
    };

    for (let i = 0; i < surface.items.length; i++) {
      const item = surface.items[i];
      if (item.run) {
        if (!item.leaves) continue;
        stats.runs++;
        const r = item._rKey ? frameRasters.get(item._rKey) : null;
        if (!r) continue;
        pushOver({
          kind: 'over',
          a: r.surf,
          alpha: 1,
          clipRect: [0, 0, W, H],
          cov: null,
          screenBox: [r.surf.x, r.surf.y, r.surf.x + r.surf.w, r.surf.y + r.surf.h],
          release: r.temp ? [r.surf] : null,
        });
        continue;
      }

      const c0 = item.cmd;
      const src = layerSource(item);
      const mode = item._mode;
      const unbounded = UNBOUNDED_MODES.has(mode);
      const clipRect = item._clipRect;

      if (isEmptyBox(clipRect) || (!src && !unbounded)) {
        if (src?.temp) release(src.surf);
        continue;
      }

      const cov = item._covKey ? (frameRasters.get(item._covKey) ?? null) : null;

      if (mode === 0) {
        const s = src.surf;
        const sBox = intersectBox([s.x, s.y, s.x + s.w, s.y + s.h], clipRect);
        let shBox = [0, 0, 0, 0], blurredRes = null, shColor = null, shOff = null;
        if (c0.shadow) {
          const sh = c0.shadow, a = Math.min(1, Math.max(0, sh.rgba[3])), qa = Math.round(a * 255) / 255;
          shColor = [clamp8(sh.rgba[0]) / 255 * qa, clamp8(sh.rgba[1]) / 255 * qa, clamp8(sh.rgba[2]) / 255 * qa, qa];
          const sigma = sh.r * scaleNow;
          blurredRes = sigma > 0 ? blur(s, sigma, true) : { surf: s, temp: false };
          stats.shadows++;
          if (blurredRes) {
            shOff = [sh.dx * scaleNow, sh.dy * scaleNow];
            shBox = intersectBox(shadowScreenBox(blurredRes.surf, shOff), clipRect);
          }
        }
        if (isEmptyBox(unionBox(sBox, shBox))) {
          if (blurredRes?.temp) release(blurredRes.surf);
          if (src.temp) release(s);
          continue;
        }
        if (blurredRes && !isEmptyBox(shBox)) {
          pushOver({
            kind: 'shadowOver',
            b: blurredRes.surf,
            color: shColor,
            off: shOff,
            alpha: c0.alpha,
            clipRect,
            cov: cov?.surf ?? null,
            screenBox: shBox,
            release: blurredRes.temp ? [blurredRes.surf] : null,
          });
        } else if (blurredRes?.temp) {
          release(blurredRes.surf);
        }
        if (!isEmptyBox(sBox)) {
          pushOver({
            kind: 'over',
            a: s,
            alpha: c0.alpha,
            clipRect,
            cov: cov?.surf ?? null,
            screenBox: sBox,
            release: src.temp ? [s] : null,
          });
        } else if (src.temp) {
          release(s);
        }
        continue;
      }

      // Non-zero blend mode: flush pending source-over batch first, then blend into a fresh target.
      if (!target) ensureTarget([0, 0, W, H]);
      if (batch.length || !targetInitialized) {
        flushBatch(target, batch, false, targetInitialized, initClear);
        targetInitialized = true;
      }

      const s = src?.surf ?? dummySurf;
      const tBox = [target.x, target.y, target.x + target.w, target.y + target.h];
      let shSurf = null;
      if (c0.shadow && src) {
        const sh = c0.shadow, a = Math.min(1, Math.max(0, sh.rgba[3])), qa = Math.round(a * 255) / 255;
        const color = [clamp8(sh.rgba[0]) / 255 * qa, clamp8(sh.rgba[1]) / 255 * qa, clamp8(sh.rgba[2]) / 255 * qa, qa];
        const sigma = sh.r * scaleNow;
        const blurredRes = sigma > 0 ? blur(s, sigma, true) : { surf: s, temp: false };
        stats.shadows++;
        if (blurredRes) {
          const off = [sh.dx * scaleNow, sh.dy * scaleNow];
          const shBox = intersectBox(shadowScreenBox(blurredRes.surf, off), tBox);
          if (!isEmptyBox(shBox)) {
            shSurf = acquire(shBox[0], shBox[1], shBox[2] - shBox[0], shBox[3] - shBox[1]);
            singlePass(P.shadow, shSurf, { b: blurredRes.surf, color, off });
          }
          if (blurredRes.temp) release(blurredRes.surf);
        }
      }
      const blendOnto = (tex) => {
        const o = acquire(target.x, target.y, target.w, target.h);
        stats.blends++;
        singlePass(P.blend, o, { a: tex, b: target, c: cov?.surf ?? null, alpha: c0.alpha, clipRect, mode });
        release(target);
        target = o;
      };
      if (shSurf) { blendOnto(shSurf); release(shSurf); }
      blendOnto(s);
      if (src?.temp) release(src.surf);
    }

    if (!target) {
      if (isEmptyBox(batchBounds)) {
        for (let i = 0; i < batch.length; i++) if (batch[i].release) for (const t of batch[i].release) release(t);
        return null;
      }
      ensureTarget(batchBounds);
    }
    if (batch.length || !targetInitialized) {
      flushBatch(target, batch, isSwap, targetInitialized, initClear);
    }
    return isSwap ? null : { surf: target, temp: true };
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
      resize(width, height, scale);
      scaleNow = scale; frameNo++; stats.frames++; skipped.length = 0; seenNow = new Set(); commandsNow = frame.commands;
      uoff = 0; uFlushed = 0; buoff = 0; buFlushed = 0;
      frameRasters = new Map();
      frameAtlases = [];
      enc = device.createCommandEncoder();

      // Phase 1: lift full-screen solid background into render-pass clearValue, then rasterize + upload all uncached runs in ONE atlas pass!
      const rootClear = extractRootClearColor(root, scale, W, H);
      const pendingMap = new Map(), pendingList = [];
      collectSurfaceJobs(root, pendingMap, pendingList);
      rasterizePlanned(pendingList);

      // Phase 2: encode all GPU blurs, masks, blends and batched source-over composites
      const shown = pctx.getCurrentTexture();
      const shownTarget = { tex: shown, view: shown.createView(), x: 0, y: 0, w: W, h: H, ox: 0, oy: 0, tw: W, th: H, scale: 1 };
      if (!surfaceHasBlend(root)) {
        drawSurface(root, shownTarget, rootClear);
      } else {
        const out = drawSurface(root, null, rootClear);
        if (out) {
          singlePass(P.present, shownTarget, { a: out.surf });
          if (out.temp) release(out.surf);
        } else {
          const p = enc.beginRenderPass({ colorAttachments: [{ view: shownTarget.view, loadOp: 'clear', clearValue: rootClear, storeOp: 'store' }] });
          p.end();
        }
      }

      // Release frame atlas textures back to pool (safe: submit happens right now before next frame)
      for (let i = 0; i < frameAtlases.length; i++) release(frameAtlases[i]);
      frameAtlases = [];
      frameRasters = null;

      flush(false);
      if (retiredBuffers.length) {
        for (let i = 0; i < retiredBuffers.length; i++) retiredBuffers[i].destroy();
        retiredBuffers.length = 0;
      }
      if (retiredTextures.length) {
        for (let i = 0; i < retiredTextures.length; i++) retiredTextures[i].destroy();
        retiredTextures.length = 0;
      }

      // Cache retention: keep what was drawn in this frame, then LRU within CACHE_BYTES
      seen = seenNow;
      if (cacheBytes > CACHE_BYTES) {
        for (const [k, e] of [...cache].sort((x, y) => x[1].frame - y[1].frame)) {
          if (cacheBytes <= CACHE_BYTES || e.frame === frameNo) break;
          e.surf.tex.destroy();
          if (e.blurs) for (const b of e.blurs.values()) b.tex.destroy();
          cache.delete(k); cacheBytes -= e.bytes;
        }
      }
      for (const [k, e] of cache) {
        if (e.frame < frameNo - 1 && !seen.has(k)) {
          e.surf.tex.destroy();
          if (e.blurs) for (const b of e.blurs.values()) b.tex.destroy();
          cache.delete(k); cacheBytes -= e.bytes;
        }
      }

      return { bitmap: present.transferToImageBitmap(), skipped: skipped.slice() };
    },
    /** Waits until the GPU has finished what was submitted (timing). */
    done: () => device.queue.onSubmittedWorkDone(),
    /** Releases transient GPU textures and offscreen atlas canvases on idle/background. */
    trim({ aggressive = false } = {}) {
      clearPool();
      clearAtlasTexes();
      if (atlasCanvas) { try { atlasCanvas.width = 0; atlasCanvas.height = 0; } catch {} atlasCanvas = null; atlasCtx = null; }
      for (const b of retiredBuffers) b.destroy();
      retiredBuffers.length = 0;
      for (const t of retiredTextures) t.destroy();
      retiredTextures.length = 0;
      if (aggressive) {
        clearCache();
        for (const wb of weightCache.values()) wb.destroy();
        weightCache.clear();
      }
    },
    destroy() {
      clearPool(); clearCache(); clearAtlasTexes();
      for (const wb of weightCache.values()) wb.destroy();
      weightCache.clear();
      ubuf.destroy(); bubuf.destroy(); dummyTex.destroy();
      for (const b of retiredBuffers) b.destroy();
      retiredBuffers.length = 0;
      for (const t of retiredTextures) t.destroy();
      retiredTextures.length = 0;
      device.destroy();
    },
    get cacheEntries() { return cache.size; },
  };
  return { ok: true, renderer };
}
