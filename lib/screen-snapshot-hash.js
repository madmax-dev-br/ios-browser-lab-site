// Compact perceptual snapshot hash for iOS Browser Lab screens:
//   v1:<visual-128-hex (512 bits)>:<tree-64-hex (256 bits)>
//
// Visual hash (512 bits = 8 chunks in a 2×4 mobile-proportioned grid, 64 bits per chunk):
//   - 24 bits: horizontal dHash (4×6 comparisons on a 5×6 luminance grid of the chunk)
//   - 24 bits: vertical   dHash (4×6 comparisons on a 4×7 luminance grid of the chunk)
//   - 16 bits: color signature (top half + bottom half of the chunk, each RGB 3-3-2)
//
// Component tree hash (256 bits):
//   - 256-bit SimHash over visible UIKit views, SwiftUI nodes, or rendered draw commands.
//
// Pure ESM, zero dependencies, no process.* (runs in browser, Web Worker, and Node).

export const HASH_VERSION = 'v1';
export const CHUNK_COLS = 2;
export const CHUNK_ROWS = 4;
export const CHUNK_COUNT = CHUNK_COLS * CHUNK_ROWS; // 8 chunks
export const CHUNK_BYTES = 8; // 64 bits per chunk: 3B H-dHash + 3B V-dHash + 2B RGB332 color
export const VISUAL_BYTES = CHUNK_COUNT * CHUNK_BYTES; // 64 bytes = 512 bits = 128 hex chars
export const TREE_BITS = 256;
export const TREE_BYTES = TREE_BITS / 8; // 32 bytes = 256 bits = 64 hex chars

const STRUCTURE_BITS_PER_CHUNK = 48; // 24 horizontal + 24 vertical
const DEFAULT_STRUCTURE_WEIGHT = 0.65;
const DEFAULT_COLOR_WEIGHT = 0.35;
const DEFAULT_VISUAL_WEIGHT = 0.65;
const DEFAULT_TREE_WEIGHT = 0.35;

const POPCOUNT_BYTE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let n = i, c = 0;
  while (n) { n &= n - 1; c++; }
  POPCOUNT_BYTE[i] = c;
}

const round2 = (value) => Math.round(value * 100) / 100;

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function hexToBytes(hex, expectedBytes, label) {
  if (typeof hex !== 'string' || hex.length !== expectedBytes * 2 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error(`Invalid ${label} hash: expected ${expectedBytes * 2} hex characters.`);
  }
  const out = new Uint8Array(expectedBytes);
  for (let i = 0; i < expectedBytes; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Extracts { data: Uint8ClampedArray|Uint8Array, width, height } from a pixel buffer or Canvas. */
function extractPixels(source) {
  if (!source || typeof source !== 'object') throw new Error('Visual hash requires an ImageData/RGBA object or Canvas.');
  if (typeof source.getContext === 'function') {
    const width = source.width | 0, height = source.height | 0;
    if (!(width > 0 && height > 0)) throw new Error('Canvas has empty dimensions.');
    const ctx = source.getContext('2d');
    if (!ctx || typeof ctx.getImageData !== 'function') throw new Error('Canvas 2D context is not available.');
    const img = ctx.getImageData(0, 0, width, height);
    return { data: img.data, width, height };
  }
  const width = source.width | 0, height = source.height | 0;
  const data = source.data;
  if (!(width > 0 && height > 0) || !data || data.length < width * height * 4) {
    throw new Error('Invalid RGBA pixel buffer: expected { data, width, height } with length >= width * height * 4.');
  }
  return { data, width, height };
}

/** Area-averaged RGBA over a floating-point rectangle [x0, x1) × [y0, y1) inside (width, height). */
function sampleRegionRgb(data, width, height, x0, y0, x1, y1) {
  const ix0 = Math.max(0, Math.min(width - 1, Math.floor(x0)));
  const iy0 = Math.max(0, Math.min(height - 1, Math.floor(y0)));
  const ix1 = Math.max(ix0 + 1, Math.min(width, Math.ceil(x1)));
  const iy1 = Math.max(iy0 + 1, Math.min(height, Math.ceil(y1)));
  let r = 0, g = 0, b = 0, count = 0;
  for (let y = iy0; y < iy1; y++) {
    let idx = (y * width + ix0) * 4;
    for (let x = ix0; x < ix1; x++, idx += 4) {
      r += data[idx];
      g += data[idx + 1];
      b += data[idx + 2];
      count++;
    }
  }
  if (!count) return { r: 0, g: 0, b: 0, luma: 0 };
  const mr = r / count, mg = g / count, mb = b / count;
  return { r: mr, g: mg, b: mb, luma: 0.2126 * mr + 0.7152 * mg + 0.0722 * mb };
}

/** Encodes RGB [0..255] into 8-bit RGB 3-3-2 (RRRGGGBB). */
function encodeRgb332(r, g, b) {
  const r3 = Math.max(0, Math.min(7, Math.round((r / 255) * 7)));
  const g3 = Math.max(0, Math.min(7, Math.round((g / 255) * 7)));
  const b2 = Math.max(0, Math.min(3, Math.round((b / 255) * 3)));
  return (r3 << 5) | (g3 << 2) | b2;
}

/** Normalized channel difference [0..1] between two RGB 3-3-2 bytes. */
function rgb332Distance(a, b) {
  const dr = Math.abs(((a >> 5) & 7) - ((b >> 5) & 7)) / 7;
  const dg = Math.abs(((a >> 2) & 7) - ((b >> 2) & 7)) / 7;
  const db = Math.abs((a & 3) - (b & 3)) / 3;
  return 0.30 * dr + 0.59 * dg + 0.11 * db;
}

/** Computes a 512-bit (128-hex-char) chunked visual + color hash from RGBA pixels or a Canvas. */
export function computeVisualHash(source) {
  const { data, width, height } = extractPixels(source);
  const bytes = new Uint8Array(VISUAL_BYTES);
  const chunkW = width / CHUNK_COLS;
  const chunkH = height / CHUNK_ROWS;

  for (let row = 0; row < CHUNK_ROWS; row++) {
    for (let col = 0; col < CHUNK_COLS; col++) {
      const chunkIdx = row * CHUNK_COLS + col;
      const base = chunkIdx * CHUNK_BYTES;
      const cx0 = col * chunkW;
      const cy0 = row * chunkH;

      // 1) Horizontal dHash: 5×6 luminance grid -> 4×6 = 24 bits (3 bytes)
      const hCols = 5, hRows = 6;
      const hGrid = new Float64Array(hCols * hRows);
      const hCellW = chunkW / hCols, hCellH = chunkH / hRows;
      for (let gy = 0; gy < hRows; gy++) {
        for (let gx = 0; gx < hCols; gx++) {
          hGrid[gy * hCols + gx] = sampleRegionRgb(
            data, width, height,
            cx0 + gx * hCellW, cy0 + gy * hCellH,
            cx0 + (gx + 1) * hCellW, cy0 + (gy + 1) * hCellH,
          ).luma;
        }
      }
      let hBits = 0;
      for (let gy = 0; gy < hRows; gy++) {
        for (let gx = 0; gx < hCols - 1; gx++) {
          const left = hGrid[gy * hCols + gx];
          const right = hGrid[gy * hCols + gx + 1];
          hBits = (hBits << 1) | (left > right ? 1 : 0);
        }
      }
      bytes[base] = (hBits >>> 16) & 0xff;
      bytes[base + 1] = (hBits >>> 8) & 0xff;
      bytes[base + 2] = hBits & 0xff;

      // 2) Vertical dHash: 4×7 luminance grid -> 4×6 = 24 bits (3 bytes)
      const vCols = 4, vRows = 7;
      const vGrid = new Float64Array(vCols * vRows);
      const vCellW = chunkW / vCols, vCellH = chunkH / vRows;
      for (let gy = 0; gy < vRows; gy++) {
        for (let gx = 0; gx < vCols; gx++) {
          vGrid[gy * vCols + gx] = sampleRegionRgb(
            data, width, height,
            cx0 + gx * vCellW, cy0 + gy * vCellH,
            cx0 + (gx + 1) * vCellW, cy0 + (gy + 1) * vCellH,
          ).luma;
        }
      }
      let vBits = 0;
      for (let gy = 0; gy < vRows - 1; gy++) {
        for (let gx = 0; gx < vCols; gx++) {
          const top = vGrid[gy * vCols + gx];
          const bottom = vGrid[(gy + 1) * vCols + gx];
          vBits = (vBits << 1) | (top > bottom ? 1 : 0);
        }
      }
      bytes[base + 3] = (vBits >>> 16) & 0xff;
      bytes[base + 4] = (vBits >>> 8) & 0xff;
      bytes[base + 5] = vBits & 0xff;

      // 3) Color signature: top half + bottom half of chunk, each RGB 3-3-2 (2 bytes)
      const midY = cy0 + chunkH / 2;
      const topRgb = sampleRegionRgb(data, width, height, cx0, cy0, cx0 + chunkW, midY);
      const botRgb = sampleRegionRgb(data, width, height, cx0, midY, cx0 + chunkW, cy0 + chunkH);
      bytes[base + 6] = encodeRgb332(topRgb.r, topRgb.g, topRgb.b);
      bytes[base + 7] = encodeRgb332(botRgb.r, botRgb.g, botRgb.b);
    }
  }

  return bytesToHex(bytes);
}

/** Compares two 512-bit visual hashes and returns global + per-chunk percentages. */
export function compareVisualHash(hashA, hashB, {
  structureWeight = DEFAULT_STRUCTURE_WEIGHT,
  colorWeight = DEFAULT_COLOR_WEIGHT,
  chunkThreshold = 10,
  ignoreChunks = [],
} = {}) {
  const a = hexToBytes(hashA, VISUAL_BYTES, 'visual');
  const b = hexToBytes(hashB, VISUAL_BYTES, 'visual');
  const ignoredSet = new Set(ignoreChunks);
  const weightSum = structureWeight + colorWeight || 1;
  const sw = structureWeight / weightSum;
  const cw = colorWeight / weightSum;

  const chunks = [];
  let activeCount = 0;
  let sumStructure = 0, sumColor = 0, sumTotal = 0;
  let maxChunkDiff = 0;

  for (let i = 0; i < CHUNK_COUNT; i++) {
    const base = i * CHUNK_BYTES;
    let structBitsDiff = 0;
    for (let j = 0; j < 6; j++) structBitsDiff += POPCOUNT_BYTE[a[base + j] ^ b[base + j]];
    const structureDiff = (structBitsDiff / STRUCTURE_BITS_PER_CHUNK) * 100;

    const topColorDiff = rgb332Distance(a[base + 6], b[base + 6]);
    const botColorDiff = rgb332Distance(a[base + 7], b[base + 7]);
    const colorDiff = ((topColorDiff + botColorDiff) / 2) * 100;

    const totalDiff = sw * structureDiff + cw * colorDiff;
    const ignored = ignoredSet.has(i);
    const row = Math.floor(i / CHUNK_COLS);
    const col = i % CHUNK_COLS;

    const entry = {
      index: i,
      row,
      col,
      label: `r${row}c${col}`,
      totalDiff: round2(totalDiff),
      structureDiff: round2(structureDiff),
      colorDiff: round2(colorDiff),
      ignored,
    };
    chunks.push(entry);

    if (!ignored) {
      activeCount++;
      sumStructure += structureDiff;
      sumColor += colorDiff;
      sumTotal += totalDiff;
      if (totalDiff > maxChunkDiff) maxChunkDiff = totalDiff;
    }
  }

  const denom = activeCount || 1;
  const changedChunks = chunks
    .filter((c) => !c.ignored && c.totalDiff >= chunkThreshold)
    .sort((x, y) => y.totalDiff - x.totalDiff);

  return {
    exact: hashA.toLowerCase() === hashB.toLowerCase(),
    totalDiff: round2(sumTotal / denom),
    structureDiff: round2(sumStructure / denom),
    colorDiff: round2(sumColor / denom),
    maxChunkDiff: round2(maxChunkDiff),
    chunks,
    changedChunks,
  };
}

// ---------------------------------------------------------------------------
// Component Tree Hash (256-bit SimHash over iOS UIKit / SwiftUI / rendered trees)
// ---------------------------------------------------------------------------

const simpleType = (type) => {
  const s = String(type ?? '').replace(/^L|;$/g, '').replaceAll('/', '.');
  return s.slice(s.lastIndexOf('.') + 1) || s || 'Node';
};

/** Quantizes a coordinate relative to screen dimension into 0..20 buckets (~5% steps). */
function quantize(value, span) {
  if (!Number.isFinite(value) || !(span > 0)) return 0;
  return Math.max(0, Math.min(20, Math.round((value / span) * 20)));
}

function rectOf(node) {
  if (node.screenRect && Number.isFinite(node.screenRect.width)) {
    return { left: node.screenRect.left ?? node.screenRect.x ?? 0, top: node.screenRect.top ?? node.screenRect.y ?? 0, width: node.screenRect.width, height: node.screenRect.height };
  }
  if (Array.isArray(node.screenFrame) && node.screenFrame.length >= 4) {
    return { left: node.screenFrame[0], top: node.screenFrame[1], width: node.screenFrame[2], height: node.screenFrame[3] };
  }
  if (node.bounds && Number.isFinite(node.bounds.left)) {
    return { left: node.bounds.left, top: node.bounds.top, width: (node.bounds.right ?? node.bounds.left) - node.bounds.left, height: (node.bounds.bottom ?? node.bounds.top) - node.bounds.top };
  }
  if (Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.w) && Number.isFinite(node.h)) {
    return { left: node.x, top: node.y, width: node.w, height: node.h };
  }
  return null;
}

/** Extracts weighted canonical features from an iOS layout tree, frame commands, or generic UI tree. */
export function extractTreeFeatures(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return [];
  const counts = new Map();
  const features = [];
  const add = (key, weight = 1) => {
    const n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    features.push({ key: `${key}#${n}`, weight });
  };

  const screenW = Math.max(1, snapshot.width ?? snapshot.screenWidth ?? 402);
  const screenH = Math.max(1, snapshot.height ?? snapshot.screenHeight ?? 874);

  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 96 || features.length > 16384) return;
    if (node.hidden === true || node.visible === false || node.alpha === 0) return;
    const type = simpleType(node.className || node.swiftType || node.name || node.type || node.role || node.kind);
    const id = node.accessibilityIdentifier ?? node.testTag ?? node.id ?? '';
    add(`n:${depth}:${type}:${id}`, 1);
    const r = rectOf(node);
    if (r) {
      add(`b:${type}:${quantize(r.left, screenW)},${quantize(r.top, screenH)},${quantize(r.width, screenW)},${quantize(r.height, screenH)}`, 1);
    }
    if (typeof node.text === 'string' && node.text.trim()) add(`t:${type}:${node.text.trim()}`, 2.5);
    if (typeof node.label === 'string' && node.label.trim()) add(`l:${type}:${node.label.trim()}`, 2);
    if (typeof node.accessibilityLabel === 'string' && node.accessibilityLabel.trim()) add(`a:${type}:${node.accessibilityLabel.trim()}`, 1.5);
    if (typeof node.imageName === 'string' && node.imageName.trim()) add(`i:${type}:${node.imageName.trim()}`, 1.5);
    if (Array.isArray(node.actions) && node.actions.length) {
      add(`act:${type}:${node.actions.map((a) => a?.selector ?? a?.actionTitle ?? String(a)).sort().join(',')}`, 1);
    }
    const kids = node.children ?? node.subviews;
    if (Array.isArray(kids)) {
      for (const child of kids) visit(child, depth + 1);
    }
  };

  if (Array.isArray(snapshot)) {
    for (const root of snapshot) visit(root, 0);
    return features;
  }
  if (Array.isArray(snapshot.roots)) {
    for (const root of snapshot.roots) visit(root, 0);
    return features;
  }
  if (Array.isArray(snapshot.windows)) {
    for (const win of snapshot.windows) visit(win, 0);
    return features;
  }
  if (Array.isArray(snapshot.commands)) {
    for (const cmd of snapshot.commands) {
      if (!cmd || cmd.kind === 'save' || cmd.kind === 'restore') continue;
      visit(cmd, 0);
    }
    return features;
  }
  visit(snapshot, 0);
  return features;
}

/** 64-bit FNV-1a with seed mixing + SplitMix64 avalanche, returning a BigInt in [0, 2^64). */
function hash64(text, seed) {
  let h = (0xcbf29ce484222325n ^ BigInt(seed)) & 0xffffffffffffffffn;
  const prime = 0x100000001b3n;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * prime) & 0xffffffffffffffffn;
  }
  h ^= h >> 30n;
  h = (h * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
  h ^= h >> 27n;
  h = (h * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  h ^= h >> 31n;
  return h;
}

const SIMHASH_SEEDS = [0x243f6a8885a308d3n, 0x13198a2e03707344n, 0xa4093822299f31d0n, 0x082efa98ec4e6c89n];

/** Computes a 256-bit (64-hex-char) SimHash of the component tree. */
export function computeTreeHash(snapshot) {
  const features = extractTreeFeatures(snapshot);
  const acc = new Float64Array(TREE_BITS);

  if (features.length === 0) features.push({ key: '__empty_tree__', weight: 1 });

  for (let f = 0; f < features.length; f++) {
    const { key, weight } = features[f];
    for (let s = 0; s < 4; s++) {
      const h = hash64(key, SIMHASH_SEEDS[s]);
      const offset = s * 64;
      for (let bit = 0; bit < 64; bit++) {
        acc[offset + bit] += ((h >> BigInt(bit)) & 1n) ? weight : -weight;
      }
    }
  }

  const bytes = new Uint8Array(TREE_BYTES);
  for (let i = 0; i < TREE_BITS; i++) {
    if (acc[i] >= 0) bytes[i >> 3] |= (1 << (7 - (i & 7)));
  }
  return bytesToHex(bytes);
}

/** Compares two 256-bit component tree SimHashes and returns the difference percentage. */
export function compareTreeHash(hashA, hashB) {
  const a = hexToBytes(hashA, TREE_BYTES, 'tree');
  const b = hexToBytes(hashB, TREE_BYTES, 'tree');
  let hammingBits = 0;
  for (let i = 0; i < TREE_BYTES; i++) hammingBits += POPCOUNT_BYTE[a[i] ^ b[i]];
  return {
    exact: hammingBits === 0,
    diffPercent: round2((hammingBits / TREE_BITS) * 100),
    hammingBits,
    totalBits: TREE_BITS,
  };
}

// ---------------------------------------------------------------------------
// Unified Screen Snapshot Hash: v1:<visual-128-hex|->:<tree-64-hex|->
// ---------------------------------------------------------------------------

/** Builds a unified snapshot hash string combining 512-bit visual+color hash and 256-bit tree hash. */
export function createScreenSnapshotHash({ pixels = null, canvas = null, snapshot = null } = {}) {
  const visualSource = pixels ?? canvas;
  const visualHex = visualSource ? computeVisualHash(visualSource) : '-';
  const treeHex = snapshot ? computeTreeHash(snapshot) : '-';
  if (visualHex === '-' && treeHex === '-') {
    throw new Error('Provide at least one of { pixels, canvas, snapshot } to create a snapshot hash.');
  }
  return `${HASH_VERSION}:${visualHex}:${treeHex}`;
}

/** Parses a unified snapshot hash string into { version, visual, tree }. */
export function parseScreenSnapshotHash(hash) {
  if (typeof hash !== 'string') throw new Error('Snapshot hash must be a string.');
  const parts = hash.trim().split(':');
  if (parts.length !== 3 || parts[0] !== HASH_VERSION) {
    throw new Error(`Unsupported snapshot hash format (expected "${HASH_VERSION}:<visual>:<tree>").`);
  }
  const visual = parts[1] === '-' ? null : parts[1];
  const tree = parts[2] === '-' ? null : parts[2];
  if (visual) hexToBytes(visual, VISUAL_BYTES, 'visual');
  if (tree) hexToBytes(tree, TREE_BYTES, 'tree');
  return { version: parts[0], visual, tree };
}

/** Compares two unified snapshot hashes and evaluates pass/fail against thresholds. */
export function compareScreenSnapshotHash(hashA, hashB, {
  visualWeight = DEFAULT_VISUAL_WEIGHT,
  treeWeight = DEFAULT_TREE_WEIGHT,
  structureWeight = DEFAULT_STRUCTURE_WEIGHT,
  colorWeight = DEFAULT_COLOR_WEIGHT,
  chunkThreshold = 10,
  ignoreChunks = [],
  maxTotalDiff = 3,
  maxChunkDiff = 12,
  maxTreeDiff = 2,
} = {}) {
  const a = parseScreenSnapshotHash(hashA);
  const b = parseScreenSnapshotHash(hashB);

  const visual = a.visual && b.visual
    ? compareVisualHash(a.visual, b.visual, { structureWeight, colorWeight, chunkThreshold, ignoreChunks })
    : null;
  const tree = a.tree && b.tree
    ? compareTreeHash(a.tree, b.tree)
    : null;

  if (!visual && !tree) {
    throw new Error('The two snapshot hashes share neither a visual part nor a tree part to compare.');
  }

  let totalDiff;
  if (visual && tree) {
    const sum = visualWeight + treeWeight || 1;
    totalDiff = round2((visualWeight / sum) * visual.totalDiff + (treeWeight / sum) * tree.diffPercent);
  } else {
    totalDiff = visual ? visual.totalDiff : tree.diffPercent;
  }

  const reasons = [];
  if (totalDiff > maxTotalDiff) reasons.push(`totalDiff ${totalDiff}% > ${maxTotalDiff}%`);
  if (visual && visual.maxChunkDiff > maxChunkDiff) {
    const worst = visual.chunks.filter((c) => !c.ignored).sort((x, y) => y.totalDiff - x.totalDiff)[0];
    reasons.push(`chunk ${worst.label} diff ${visual.maxChunkDiff}% > ${maxChunkDiff}%`);
  }
  if (tree && tree.diffPercent > maxTreeDiff) reasons.push(`treeDiff ${tree.diffPercent}% > ${maxTreeDiff}%`);

  return {
    passed: reasons.length === 0,
    exact: (visual ? visual.exact : true) && (tree ? tree.exact : true),
    totalDiff,
    visual,
    tree,
    reasons,
  };
}
