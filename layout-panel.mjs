// Layout Inspector: inspects both the real SwiftUI component hierarchy (via OpenSwiftUI's
// on-demand `swiftuiTree` SPI over Compute's TreeElement graph) and the UIKit view hierarchy
// (via the binary engine's read-only `viewTree` heap/window reader), with a draw-command
// fallback (`renderedHierarchyOf`).
//
// Modeled after apk-browser-lab's Compose/Layout Inspector:
//   - Toolbar: Capture, Inspect-on-screen picker, Auto-update toggle, Full tree toggle,
//     live search filter, Copy JSON.
//   - Split view: keyboard-navigable indented component tree on the left (highlighting the
//     element on the device screen), and cropped screenshot preview + full properties &
//     "Open in Code" jump on the right.
import { decodeFrameInPlace } from './engines/source-dev/host/frame-codec.mjs?b=77178e625a91feca8f4323010710f98c953061c4';

const el = (tag, className, text) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
};
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, ''));
const r2 = (v) => Math.round(v * 100) / 100;
const SWIFTUI_HOST = /Hosting(View|Controller)|_UIHostingView|_LabHosting/;
const LEAF_KINDS = new Set(['text', 'rect', 'roundedRect', 'rrect', 'ellipse', 'image', 'symbolPlaceholder', 'bitmap', 'path', 'stroke']);
const DETAIL_W = 330, DETAIL_H = 210;

// ---- Fallback rendered-frame hierarchy (used when SwiftUI tree recording is off or paused) -----------------

function pathBox(d) {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (let i = 0; i < d.length;) {
    const n = d[i] === 0 || d[i] === 1 ? 2 : d[i] === 2 ? 4 : d[i] === 3 ? 6 : 0;
    for (let k = 0; k < n; k += 2) {
      const x = d[i + 1 + k], y = d[i + 2 + k];
      if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y;
    }
    i += 1 + n;
  }
  return Number.isFinite(l) ? { x: l, y: t, w: r - l, h: b - t } : null;
}

const mapBox = (box, t) => {
  if (!Array.isArray(t) || !t.length) return { left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h };
  const [a = 1, b = 0, cc = 0, d = 1, tx = 0, ty = 0] = t;
  const xs = [], ys = [];
  for (const [px, py] of [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) {
    xs.push(a * px + cc * py + tx); ys.push(b * px + d * py + ty);
  }
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
};

const clipBox = (bounds, clip) => {
  if (!clip) return bounds;
  const left = Math.max(bounds.left, clip.left), top = Math.max(bounds.top, clip.top);
  const right = Math.min(bounds.right, clip.right), bottom = Math.min(bounds.bottom, clip.bottom);
  return (right > left && bottom > top) ? { left, top, right, bottom } : null;
};

const containsRect = (outer, inner, tol = 2) => (
  inner[0] >= outer[0] - tol && inner[1] >= outer[1] - tol &&
  inner[0] + inner[2] <= outer[0] + outer[2] + tol &&
  inner[1] + inner[3] <= outer[1] + outer[3] + tol &&
  (outer[2] * outer[3] > inner[2] * inner[3] + 16)
);

/**
 * Builds a structured component hierarchy from the active frame's draw list (`frame.commands`), optionally clipped
 * to a screen rectangle `region` (`[x, y, w, h]`). Kept as fallback when SwiftUI ViewGraph tree is unavailable.
 */
export function renderedHierarchyOf(frame, region = null, maxNodes = 800) {
  decodeFrameInPlace(frame);
  const cmds = frame?.commands;
  if (!Array.isArray(cmds) || !cmds.length) return [];
  const root = { children: [] };
  const scopes = [{ node: root, clip: region ? { left: region[0], top: region[1], right: region[0] + region[2], bottom: region[1] + region[3] } : null }];
  const saved = [], layers = [];
  let total = 0;

  const pushNode = (n) => {
    total++;
    scopes[scopes.length - 1].node.children.push(n);
  };

  for (let i = 0; i < cmds.length && total < maxNodes; i++) {
    const c = cmds[i]; if (!c) continue;
    if (c.kind === 'save') { saved.push(scopes.length); continue; }
    if (c.kind === 'restore') {
      if (saved.length) {
        const target = saved.pop();
        while (scopes.length > target) scopes.pop();
      }
      continue;
    }
    if (c.kind === 'layer') {
      layers.push({ depth: saved.length, scopeLen: scopes.length });
      const hasBox = [c.x, c.y, c.w, c.h].every(Number.isFinite) && c.w > 0 && c.h > 0;
      const b = hasBox ? clipBox(mapBox({ x: c.x, y: c.y, w: c.w, h: c.h }, c.transform), scopes[scopes.length - 1].clip) : null;
      if (hasBox && !b) {
        scopes.push({ node: { children: [] }, clip: { left: 0, top: 0, right: 0, bottom: 0 }, skip: true });
        continue;
      }
      const rect = b ? [r2(b.left), r2(b.top), r2(b.right - b.left), r2(b.bottom - b.top)] : null;
      const node = { kind: 'rendered', className: 'Layer', screenFrame: rect, alpha: c.alpha !== undefined ? r2(c.alpha) : 1, children: [] };
      pushNode(node);
      scopes.push({ node, clip: b ?? scopes[scopes.length - 1].clip });
      continue;
    }
    if (c.kind === 'endLayer') {
      const l = layers.pop();
      if (l) {
        while (scopes.length > l.scopeLen) scopes.pop();
        saved.length = Math.min(saved.length, l.depth);
      }
      continue;
    }
    if (c.kind === 'clip') {
      const box = Array.isArray(c.d) ? pathBox(c.d) : null;
      if (!box) continue;
      const curClip = scopes[scopes.length - 1].clip;
      const b = clipBox(mapBox(box, c.transform), curClip);
      if (!b) {
        scopes.push({ node: { children: [] }, clip: { left: 0, top: 0, right: 0, bottom: 0 }, skip: true });
        continue;
      }
      const rect = [r2(b.left), r2(b.top), r2(b.right - b.left), r2(b.bottom - b.top)];
      const node = { kind: 'rendered', className: 'ClipGroup', screenFrame: rect, children: [] };
      pushNode(node);
      scopes.push({ node, clip: b });
      continue;
    }
    if (scopes[scopes.length - 1].skip || !LEAF_KINDS.has(c.kind)) continue;
    let box;
    if (c.kind === 'text') box = { x: c.x, y: c.y - (c.ascent ?? c.size ?? 15), w: c.w, h: (c.ascent ?? c.size ?? 15) + (c.descent ?? 0) };
    else if (Array.isArray(c.d)) box = pathBox(c.d);
    else box = { x: c.x, y: c.y, w: c.w, h: c.h };
    if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) continue;
    const mapped = mapBox(box, c.transform);
    const b = clipBox(mapped, scopes[scopes.length - 1].clip);
    if (!b || !(b.right - b.left > 0.1) || !(b.bottom - b.top > 0.1)) continue;
    const rect = [r2(b.left), r2(b.top), r2(b.right - b.left), r2(b.bottom - b.top)];
    const className = c.kind === 'text' ? 'Text' : c.kind === 'symbolPlaceholder' ? 'Symbol' : c.kind === 'image' ? 'Image' : c.kind === 'bitmap' ? 'Bitmap' : c.kind === 'roundedRect' ? 'RoundedRect' : c.kind === 'ellipse' ? 'Circle/Ellipse' : c.kind === 'rect' ? 'Rect' : c.kind === 'stroke' ? 'Stroke' : 'Shape';
    pushNode({
      kind: 'rendered',
      className,
      screenFrame: rect,
      ...(c.kind === 'text' && typeof c.text === 'string' ? { text: c.text } : {}),
      ...((c.kind === 'image' || c.kind === 'symbolPlaceholder') && c.name ? { imageName: String(c.name), isSymbol: c.kind === 'symbolPlaceholder' } : {}),
      ...(c.accessibilityLabel ? { detail: String(c.accessibilityLabel) } : {}),
      ...((c.testTag ?? c.accessibilityIdentifier) ? { detail: `#${c.testTag ?? c.accessibilityIdentifier}` } : {}),
      alpha: c.opacity !== undefined && c.opacity !== 1 ? r2(c.opacity) : 1,
      children: [],
    });
  }

  function organize(list) {
    const out = [];
    for (const item of list) {
      item.children = organize(item.children);
      if ((item.className === 'Layer' || item.className === 'ClipGroup') && item.children.length === 0) continue;
      if ((item.className === 'Layer' || item.className === 'ClipGroup') && item.children.length === 1 && !item.screenFrame) {
        out.push(item.children[0]);
        continue;
      }
      const prev = out[out.length - 1];
      if (prev && prev.screenFrame && item.screenFrame &&
          (prev.className === 'RoundedRect' || prev.className === 'Rect' || prev.className === 'ClipGroup' || prev.className === 'Layer') &&
          containsRect(prev.screenFrame, item.screenFrame)) {
        prev.children.push(item);
      } else {
        out.push(item);
      }
    }
    return out;
  }
  return organize(root.children);
}

export const countRendered = (nodes) => nodes.reduce((n, x) => n + 1 + countRendered(x.children ?? []), 0);
export const countViews = (nodes) => nodes.reduce((n, x) => n + 1 + countViews(x.children ?? []), 0);

/**
 * Walks the paged `viewTree` query until the heap scan is done (or `maxPages`): { windows, scan, truncated }.
 */
export async function fetchViewTree(query, { maxPages = 60, budgetMs = 120, known = null, onPage = null } = {}) {
  if (known?.length) {
    const r = await query('viewTree', { windows: known }); const v = r?.value ?? r;
    if (!v.stale) return { windows: v.windows ?? [], scan: { scanned: 0, done: true, pages: 1, ms: v.scan?.ms ?? 0, reused: true }, truncated: !!v.truncated };
  }
  const windows = []; let after = 0, scanned = 0, ms = 0, truncated = false, pages = 0, done = false;
  while (pages < maxPages) {
    const r = await query('viewTree', { after, budgetMs });
    const v = r?.value ?? r; pages++;
    windows.push(...(v.windows ?? [])); scanned += v.scan?.scanned ?? 0; ms += v.scan?.ms ?? 0; truncated ||= !!v.truncated;
    onPage?.({ pages, scanned, windows: windows.length });
    if (v.scan?.done || v.scan?.next == null) { done = true; break; }
    after = v.scan.next;
  }
  return { windows, scan: { scanned, done, pages, ms, reused: false }, truncated };
}

// ---- SwiftUI component tree normalization -----------------------------------------------------------------

// Internal implementation helpers emitted by OpenSwiftUI's ViewGraph that do not represent user-authored views.
const REDUNDANT_IMPL_NAMES = new Set([
  'StyledTextContentView', 'TextLayoutView', 'ResolvedStyledText',
  'ShapeView', 'UnaryPositionAwareChild', 'PlatformGroupContainer',
  'StaticListRow', 'ListRowView', 'ButtonActionView',
  'LazyView', 'PlaceholderContentView', 'StaticIf', 'PresentationLayer',
  'ResolvedButtonStyle', 'ResolvedButtonStyleBody', 'ResolvedBorderedButton',
  'ResolvedPlainButton', 'ResolvedBorderlessButton', 'WrappedButtonStyleBody',
  'ButtonStyleConfiguration.Label', 'PrimitiveButtonStyleConfiguration.Label',
  'StaticSourceWriter', 'DefaultButtonStyle', 'BorderedButtonStyle',
  'BorderedProminentButtonStyle', 'BorderlessButtonStyle', 'PlainButtonStyle',
  'SystemBackgroundShape', 'UnaryViewAdaptor', 'DynamicViewContent',
  'NavigationDestinationHost', 'NavigationStackHost', 'TabViewContent',
  'ScrollViewContent', 'ListContent', 'LayoutRoot', 'ViewAlias',
  'Image.Resolved', 'ResolvedLabelStyle', 'GroupSectionsOfContent', 'Subview',
]);

// Generic SwiftUI container types that should be pruned in semantic mode when empty (e.g. parallel ViewList pass).
const EMPTY_PRUNABLE_CONTAINERS = new Set([
  'VStack', 'HStack', 'ZStack', 'LazyVStack', 'LazyHStack', 'LazyVGrid', 'LazyHGrid',
  'Button', 'Group', 'Form', 'Section', 'List', 'ScrollView', 'NavigationStack', 'TabView',
]);

// Internal modifiers that should not clutter the user-facing Modifiers list in semantic mode.
const INTERNAL_MODIFIER_NOISE = new Set([
  'HitTestBindingModifier', 'PresentationHostModifier', 'ButtonActionModifier',
  'KeyboardShortcutBindingBehavior', 'AccessibilityLargeContentViewModifier',
  'PlatformItemListTransformModifier', 'OpacityRendererEffect', 'OpacityButtonHighlightModifier',
  'StaticIf', 'StaticSourceWriter', 'ViewInputFlagModifier', 'ButtonStyleWriter',
  'ButtonStyleModifier', 'ButtonStyleContainerModifier', 'PrimitiveButtonStyleContainerModifier',
  'EnvironmentKeyWritingModifier', 'DefaultForegroundStyleModifier', 'ContentShapeModifier',
  'ContentShapeKindModifier', 'BlendModeEffect', 'CompositingGroupEffect',
]);

/**
 * Converts raw SwiftUI `TreeElement` nodes (from `swiftuiTree`) into clean Inspector tree nodes.
 * - When `fullTree` is false: collapses internal SwiftUI wrappers (`ModifiedContent`, `TupleView`,
 *   `_ConditionalContent`, `_VariadicView.Tree`, `Optional`, `AnyView`, private modifiers, button style
 *   boilerplate) while promoting `ButtonActionModifier` to semantic `Button` components, pruning empty
 *   `ViewList`-phase ghosts, deduplicating dual-pass sibling leaves, and attaching readable modifier names.
 * - When `fullTree` is true: keeps every recorded SwiftUI node including internal wrappers & modifiers.
 */
export function normalizeSwiftUINodes(rawNodes, { fullTree = false, originOffset = [0, 0] } = {}) {
  const [ox, oy] = originOffset;

  function offsetFrame(f) {
    if (!Array.isArray(f) || f.length < 4) return null;
    return [r2(f[0] + ox), r2(f[1] + oy), r2(f[2]), r2(f[3])];
  }

  function dedupeSiblings(list, parentFrame = null) {
    if (list.length <= 1) return list;
    const pKey = Array.isArray(parentFrame) && parentFrame.length >= 4 ? parentFrame.join(',') : null;
    // Collect measured (non-parent-sized) leaf keys so unlaid-out ViewList-pass duplicates can be pruned cleanly
    const measuredKeys = new Set();
    for (const item of list) {
      if (item.children.length === 0 && (item.text || item.imageName)) {
        const fKey = item.screenFrame ? item.screenFrame.join(',') : '';
        if (!pKey || fKey !== pKey) measuredKeys.add(`${item.module}|${item.name}|${item.text ?? ''}|${item.imageName ?? ''}`);
      }
    }
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const fKey = item.screenFrame ? item.screenFrame.join(',') : '';
      const isLeaf = item.children.length === 0;
      const contentKey = isLeaf && (item.text || item.imageName) ? `${item.module}|${item.name}|${item.text ?? ''}|${item.imageName ?? ''}` : null;
      if (contentKey && pKey && fKey === pKey && measuredKeys.has(contentKey)) continue;
      const sig = isLeaf ? `${item.module}|${item.name}|${item.text ?? ''}|${item.imageName ?? ''}|${fKey}` : null;
      if (sig && seen.has(sig)) continue;
      if (sig) seen.add(sig);
      out.push(item);
    }
    return out;
  }

  function unwrapSyntheticButtonStacks(list) {
    const out = [];
    for (const item of list) {
      if (item.module === 'SwiftUI' && (item.name === 'VStack' || item.name === 'HStack') && item.children.length <= 1) {
        out.push(...unwrapSyntheticButtonStacks(item.children));
      } else {
        out.push(item);
      }
    }
    return dedupeSiblings(out);
  }

  function firstTextOf(list) {
    for (const item of list) {
      if (item.text) return item.text;
      const deep = firstTextOf(item.children ?? []);
      if (deep) return deep;
    }
    return '';
  }

  function walk(node, inheritedMods, inButtonStyle = false) {
    if (!node) return [];
    const hidden = !!node.hidden;
    if (!fullTree && hidden) return [];

    const name = String(node.name || node.type || 'View');
    const isSwiftUIMod = !node.module || node.module === 'SwiftUI' || node.module === 'Swift';
    const isInternal = !!node.internal || (isSwiftUIMod && REDUNDANT_IMPL_NAMES.has(name));
    const isModifier = node.kind === 'modifier';
    const nextMods = [...inheritedMods];
    if (isModifier && node.modifierName && !INTERNAL_MODIFIER_NOISE.has(node.modifierName) && !nextMods.includes(node.modifierName) && nextMods.length < 12) {
      nextMods.push(node.modifierName);
    }

    const rawChildren = Array.isArray(node.children) ? node.children : [];

    // Promote OpenSwiftUI's ButtonActionModifier into a clean semantic SwiftUI Button node with exact screen bounds!
    if (!fullTree && isSwiftUIMod && name === 'ButtonActionModifier') {
      const rawNormalized = [];
      for (const child of rawChildren) rawNormalized.push(...walk(child, [], true));
      const cleanChildren = unwrapSyntheticButtonStacks(rawNormalized);
      if (!cleanChildren.length) return [];
      const screenFrame = offsetFrame(node.frame);
      const labelText = firstTextOf(cleanChildren);
      return [{
        source: 'swiftui',
        kind: 'swiftui',
        name: 'Button',
        className: 'Button',
        fullClassName: 'Button',
        module: 'SwiftUI',
        swiftType: 'SwiftUI.Button',
        internal: false,
        screenFrame,
        frame: screenFrame,
        hidden: false,
        alpha: node.alpha !== undefined ? node.alpha : 1,
        ...(labelText ? { text: labelText } : {}),
        ...(nextMods.length ? { modifiers: nextMods } : {}),
        children: cleanChildren,
      }];
    }

    // In semantic mode, collapse internal wrappers & modifiers and pass readable modifiers down to semantic views.
    if (!fullTree && (isInternal || isModifier)) {
      const lifted = [];
      for (const child of rawChildren) lifted.push(...walk(child, nextMods, inButtonStyle));
      if (node.state?.length && lifted.length === 1 && !lifted[0].state?.length) {
        lifted[0].state = node.state;
      }
      return dedupeSiblings(lifted);
    }

    let children = [];
    for (const child of rawChildren) children.push(...walk(child, [], inButtonStyle));
    const screenFrame = offsetFrame(node.frame);
    children = dedupeSiblings(children, screenFrame);

    // Prune empty ViewList-phase ghost containers in semantic mode (e.g. Button/HStack with 0 rendered children).
    if (!fullTree && isSwiftUIMod && node.kind !== 'app-view' && EMPTY_PRUNABLE_CONTAINERS.has(name) && children.length === 0 && !node.text && !node.imageName) {
      return [];
    }

    // Inside a Button's style implementation, unwrap redundant single-child VStack/HStack wrappers.
    if (!fullTree && inButtonStyle && isSwiftUIMod && (name === 'VStack' || name === 'HStack') && children.length <= 1) {
      return children;
    }

    // If a semantic container wraps a single child with the same name & module (e.g., VStack -> VStack), merge.
    if (!fullTree && children.length === 1 && children[0].name === name && children[0].module === node.module && !node.text && !node.imageName) {
      const merged = children[0];
      if (nextMods.length) merged.modifiers = [...new Set([...nextMods, ...(merged.modifiers ?? [])])];
      if (node.state?.length) merged.state = [...new Set([...node.state, ...(merged.state ?? [])])];
      return [merged];
    }

    const kind = node.kind === 'app-view' ? 'swiftui-app' : (isModifier ? 'swiftui-mod' : 'swiftui');
    const fullClassName = node.module && node.module !== 'SwiftUI' && node.module !== 'Swift' ? `${node.module}.${name}` : name;

    return [{
      source: 'swiftui',
      kind,
      name,
      className: name,
      fullClassName,
      module: node.module || 'SwiftUI',
      swiftType: node.type || fullClassName,
      internal: isInternal,
      screenFrame,
      frame: screenFrame,
      hidden,
      alpha: node.alpha !== undefined ? node.alpha : 1,
      ...(node.text ? { text: node.text } : {}),
      ...(node.imageName ? { imageName: node.imageName, isSymbol: !!node.isSymbol } : {}),
      ...(node.state?.length ? { state: node.state } : {}),
      ...(nextMods.length ? { modifiers: nextMods } : {}),
      children,
    }];
  }

  const out = [];
  for (const r of rawNodes ?? []) out.push(...walk(r, [], false));
  return dedupeSiblings(out);
}

// ---- Unified element flattening & crop helpers (matching apk-web/src/compose-inspector-panel.js) ----------

function fitBox(w, h, maxW, maxH) {
  if (!(w > 0 && h > 0)) return { width: 1, height: 1 };
  const s = Math.min(1, maxW / w, maxH / h);
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

function nodeAbsRect(n, parentAbs) {
  if (Array.isArray(n.screenFrame) && n.screenFrame.length >= 4) {
    return [n.screenFrame[0], n.screenFrame[1], n.screenFrame[2], n.screenFrame[3], 0, 0];
  }
  if (Array.isArray(n.frame) && n.frame.length >= 4 && parentAbs) {
    return [
      parentAbs[0] + n.frame[0] - (parentAbs[4] ?? 0),
      parentAbs[1] + n.frame[1] - (parentAbs[5] ?? 0),
      n.frame[2],
      n.frame[3],
      n.boundsOrigin?.[0] ?? 0,
      n.boundsOrigin?.[1] ?? 0,
    ];
  }
  return null;
}

function buildUnifiedTree({ uikitWindows, swiftuiRoot, hostingTrees, frame, fullTree }) {
  let seq = 0;
  const nextKey = (prefix) => `${prefix}:${++seq}`;

  function wrapSwiftUI(nodes, depth, parentKey) {
    return (nodes ?? []).map((n) => {
      const key = nextKey('su');
      const rect = n.screenFrame ? { left: n.screenFrame[0], top: n.screenFrame[1], width: n.screenFrame[2], height: n.screenFrame[3] } : null;
      const item = {
        key,
        parentKey,
        depth,
        source: 'swiftui',
        kind: n.kind || 'swiftui',
        name: n.name || n.className,
        className: n.className || n.name,
        fullClassName: n.fullClassName || n.name,
        module: n.module || 'SwiftUI',
        swiftType: n.swiftType || n.name,
        internal: !!n.internal,
        text: n.text || null,
        imageName: n.imageName || null,
        isSymbol: !!n.isSymbol,
        controller: null,
        detail: n.detail || null,
        state: n.state || null,
        modifiers: n.modifiers || null,
        hidden: !!n.hidden,
        alpha: n.alpha !== undefined ? n.alpha : 1,
        frame: n.frame || n.screenFrame || null,
        screenRect: rect,
        placed: !!(rect && rect.width > 0.25 && rect.height > 0.25 && !n.hidden),
        handle: null,
        note: null,
        children: [],
      };
      item.children = wrapSwiftUI(n.children, depth + 1, key);
      return item;
    });
  }

  function wrapRendered(nodes, depth, parentKey, origin = [0, 0]) {
    return (nodes ?? []).map((n) => {
      const key = nextKey('rn');
      const sf = n.screenFrame;
      const rect = sf ? { left: sf[0], top: sf[1], width: sf[2], height: sf[3] } : null;
      const item = {
        key,
        parentKey,
        depth,
        source: 'rendered',
        kind: 'rendered',
        name: n.className || 'Element',
        className: n.className || 'Element',
        fullClassName: n.className || 'Element',
        module: 'Canvas',
        swiftType: null,
        internal: false,
        text: n.text || null,
        imageName: n.imageName || null,
        isSymbol: !!n.isSymbol,
        controller: null,
        detail: n.detail || null,
        state: null,
        modifiers: null,
        hidden: false,
        alpha: n.alpha !== undefined ? n.alpha : 1,
        frame: sf ? [r2(sf[0] - origin[0]), r2(sf[1] - origin[1]), sf[2], sf[3]] : null,
        screenRect: rect,
        placed: !!(rect && rect.width > 0.25 && rect.height > 0.25),
        handle: null,
        note: null,
        children: [],
      };
      item.children = wrapRendered(n.children, depth + 1, key, origin);
      return item;
    });
  }

  function wrapUIKit(node, parentAbs, depth, parentKey) {
    if (!fullTree && node.hidden) return null;
    const key = nextKey('uk');
    const abs = nodeAbsRect(node, parentAbs);
    const rect = abs ? { left: r2(abs[0]), top: r2(abs[1]), width: r2(abs[2]), height: r2(abs[3]) } : null;
    const isSwiftUIHost = SWIFTUI_HOST.test(`${node.className} ${node.controller ?? ''}`);
    const item = {
      key,
      parentKey,
      depth,
      source: 'uikit',
      kind: node.kind && node.kind !== 'view' ? `uikit-${node.kind}` : 'uikit',
      name: node.className,
      className: node.className,
      fullClassName: node.className,
      module: 'UIKit',
      swiftType: null,
      internal: false,
      text: node.text || null,
      imageName: node.imageName || null,
      isSymbol: !!node.isSymbol,
      controller: node.controller || null,
      detail: node.detail || null,
      state: null,
      modifiers: null,
      hidden: !!node.hidden,
      alpha: node.alpha !== undefined ? node.alpha : 1,
      frame: node.frame || node.screenFrame || null,
      screenRect: rect,
      placed: !!(rect && rect.width > 0.25 && rect.height > 0.25 && !node.hidden),
      handle: node.handle || null,
      note: node.note || null,
      children: [],
    };
    const kids = [];
    for (const c of node.children ?? []) {
      const wrapped = wrapUIKit(c, abs, depth + 1, key);
      if (wrapped) kids.push(wrapped);
    }
    if (node.subitems?.length) {
      for (const s of node.subitems) {
        const wrapped = wrapUIKit(s, abs, depth + 1, key);
        if (wrapped) kids.push(wrapped);
      }
    }
    if (isSwiftUIHost && abs) {
      const hosted = node.handle ? hostingTrees?.get(node.handle) : null;
      if (hosted?.roots?.length) {
        const norm = normalizeSwiftUINodes(hosted.roots, { fullTree, originOffset: [abs[0], abs[1]] });
        kids.push(...wrapSwiftUI(norm, depth + 1, key));
      } else if (frame) {
        const fallback = renderedHierarchyOf(frame, abs.slice(0, 4));
        kids.push(...wrapRendered(fallback, depth + 1, key, [abs[0], abs[1]]));
      }
    }
    item.children = kids;
    return item;
  }

  const roots = [];
  if (uikitWindows?.length) {
    const ordered = [...uikitWindows].sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden) || (a.level ?? 0) - (b.level ?? 0));
    for (const w of ordered) {
      const wrapped = wrapUIKit(w, [0, 0, 0, 0, 0, 0], 0, null);
      if (wrapped) roots.push(wrapped);
    }
  } else if (swiftuiRoot?.roots?.length) {
    const norm = normalizeSwiftUINodes(swiftuiRoot.roots, { fullTree });
    roots.push(...wrapSwiftUI(norm, 0, null));
  } else if (frame) {
    const fallback = renderedHierarchyOf(frame, null);
    roots.push(...wrapRendered(fallback, 0, null));
  }
  return roots;
}

function flattenTree(roots, collapsed, needle) {
  const flat = [];
  const all = [];
  const byKey = new Map();

  function matches(node) {
    if (!needle) return true;
    const hay = [
      node.name, node.fullClassName, node.module, node.swiftType,
      node.controller, node.text, node.imageName, node.detail,
      ...(node.modifiers ?? []), ...(node.state ?? []),
      node.screenRect ? `${Math.round(node.screenRect.width)}x${Math.round(node.screenRect.height)}` : '',
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(needle);
  }

  function hasMatchingDescendant(node) {
    if (matches(node)) return true;
    for (const c of node.children) if (hasMatchingDescendant(c)) return true;
    return false;
  }

  function indexAll(node) {
    all.push(node);
    byKey.set(node.key, node);
    for (const c of node.children) indexAll(c);
  }
  for (const r of roots) indexAll(r);

  function collect(node) {
    if (needle && !hasMatchingDescendant(node)) return;
    flat.push(node);
    if (!needle && collapsed.has(node.key)) return;
    for (const c of node.children) collect(c);
  }
  for (const r of roots) collect(r);

  return { flat, all, byKey };
}

function screenKindOf(allNodes, uikitWindows, swiftuiRoot) {
  const hasUIKit = (uikitWindows?.length ?? 0) > 0;
  const hasSwiftUI = allNodes.some((n) => n.source === 'swiftui') || (swiftuiRoot?.roots?.length ?? 0) > 0;
  if (hasUIKit && hasSwiftUI) return 'mixed';
  if (hasSwiftUI) return 'swiftui';
  if (hasUIKit) return 'uikit';
  return allNodes.some((n) => n.source === 'rendered') ? 'rendered' : 'empty';
}

const SCREEN_LABELS = {
  swiftui: 'SwiftUI',
  uikit: 'UIKit',
  mixed: 'UIKit + SwiftUI',
  rendered: 'SwiftUI (draw commands)',
  empty: 'No elements',
};

function kindBadgeOf(node) {
  if (node.kind === 'swiftui-app') return { label: 'App View', cls: 'ci-pill ci-pill-app' };
  if (node.kind === 'swiftui-mod') return { label: 'Modifier', cls: 'ci-pill ci-pill-mod' };
  if (node.source === 'swiftui') return { label: 'SwiftUI', cls: 'ci-pill ci-pill-swiftui' };
  if (node.source === 'uikit') return { label: 'UIKit', cls: 'ci-pill ci-pill-uikit' };
  return { label: 'Draw', cls: 'ci-pill ci-pill-draw' };
}

function exportTreeJSON(capture) {
  const strip = (n) => ({
    name: n.name,
    kind: n.kind,
    source: n.source,
    ...(n.module ? { module: n.module } : {}),
    ...(n.swiftType && n.swiftType !== n.name ? { type: n.swiftType } : {}),
    ...(n.controller ? { controller: n.controller } : {}),
    ...(n.screenRect ? { frame: [n.screenRect.left, n.screenRect.top, n.screenRect.width, n.screenRect.height] } : {}),
    ...(n.text ? { text: n.text } : {}),
    ...(n.imageName ? { imageName: n.imageName, isSymbol: n.isSymbol } : {}),
    ...(n.modifiers?.length ? { modifiers: n.modifiers } : {}),
    ...(n.state?.length ? { state: n.state } : {}),
    ...(n.hidden ? { hidden: true } : {}),
    ...(n.alpha !== 1 ? { alpha: n.alpha } : {}),
    ...(n.children.length ? { children: n.children.map(strip) } : {}),
  });
  return JSON.stringify({
    capturedAt: capture.capturedAt,
    screenKind: capture.screenKind,
    roots: capture.roots.map(strip),
  }, null, 2);
}

// ---- Panel Factory -----------------------------------------------------------------------------------------

export function createLayoutPanel({
  root,
  getEngine,
  getScreen = () => null,
  getFrame = () => null,
  onOpenClass = null,
  autoRefreshMs = 1000,
}) {
  const body = root.querySelector('.ci-body');
  const count = root.querySelector('.ci-count');

  // Toolbar matching apk-browser-lab's Compose/Layout Inspector
  const bar = el('div', 'logcat-bar ci-bar');
  const captureBtn = el('button', 'ci-refresh ci-capture', 'Capture');
  captureBtn.type = 'button';
  captureBtn.title = 'Capture the current SwiftUI & UIKit component hierarchy';

  const pickBtn = el('button', 'ci-pick', 'Inspect');
  pickBtn.type = 'button';
  pickBtn.setAttribute('aria-pressed', 'false');
  pickBtn.title = 'Click an element directly on the device screen to select it in the tree';

  const followLabel = el('label', 'logcat-auto');
  const followBox = el('input'); followBox.type = 'checkbox'; followBox.checked = true;
  followLabel.append(followBox, ' Auto-update');
  followLabel.title = 'Recapture automatically when the screen updates';

  const fullTreeLabel = el('label', 'logcat-auto');
  const fullTreeBox = el('input'); fullTreeBox.type = 'checkbox'; fullTreeBox.checked = false;
  fullTreeLabel.append(fullTreeBox, ' Full tree');
  fullTreeLabel.title = 'Include internal SwiftUI wrappers, modifiers, and hidden views';

  const filter = el('input', 'ci-filter');
  filter.type = 'search';
  filter.placeholder = 'Filter by component, class, text, module, bounds';
  filter.setAttribute('aria-label', 'Filter layout components');

  const copyBtn = el('button', 'ci-copy', 'Copy JSON');
  copyBtn.type = 'button';
  copyBtn.disabled = true;
  copyBtn.title = 'Copy the captured hierarchy as JSON';

  bar.append(captureBtn, pickBtn, followLabel, fullTreeLabel, filter, copyBtn);
  body.before(bar);

  const S = {
    running: false,
    ended: false,
    busy: false,
    pending: false,
    lastAt: 0,
    timer: 0,
    error: null,
    known: null,
    scanInfo: null,
    progress: null,
    raw: null,          // { uikit, swiftuiRoot, hostingTrees, frame, capturedAt, ms }
    roots: [],
    flat: [],
    all: [],
    byKey: new Map(),
    collapsed: new Set(),
    selectedKey: null,
    screenKind: 'empty',
    frozenCanvas: null, // frozen snapshot of #ios-canvas at capture time
    frozenWidthPt: 0,
    frozenHeightPt: 0,
    highlight: null,
    hoverHighlight: null,
    picking: false,
  };

  const setCount = (text) => { if (count) count.textContent = text; };
  const clearHighlight = (hoverOnly = false) => {
    S.hoverHighlight?.remove(); S.hoverHighlight = null;
    if (!hoverOnly) { S.highlight?.remove(); S.highlight = null; }
  };

  function paintHighlightBox(rect, { hover = false } = {}) {
    if (hover) { S.hoverHighlight?.remove(); S.hoverHighlight = null; }
    else { S.highlight?.remove(); S.highlight = null; }
    const s = getScreen();
    if (!s?.canvas || !rect || !s.width) return;
    if (!(rect.width > 0.25 && rect.height > 0.25)) return;
    const r = s.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const k = r.width / s.width;
    const mark = el('div', hover ? 'ci-highlight ci-highlight-hover' : 'ci-highlight');
    mark.setAttribute('aria-hidden', 'true');
    mark.style.position = 'fixed';
    Object.assign(mark.style, {
      left: `${r.left + rect.left * k}px`,
      top: `${r.top + rect.top * k}px`,
      width: `${Math.max(1, rect.width * k)}px`,
      height: `${Math.max(1, rect.height * k)}px`,
    });
    document.body.append(mark);
    if (hover) S.hoverHighlight = mark;
    else S.highlight = mark;
  }

  function freezeScreenCanvas() {
    const s = getScreen();
    const src = s?.canvas;
    if (!src || !src.width || !src.height) {
      S.frozenCanvas = null; S.frozenWidthPt = 0; S.frozenHeightPt = 0;
      return;
    }
    const copy = S.frozenCanvas ?? document.createElement('canvas');
    copy.width = src.width; copy.height = src.height;
    try {
      const fctx = copy.getContext('2d');
      const bgHost = src.closest?.('#ios-screen') ?? src.parentElement;
      const bg = bgHost && typeof getComputedStyle === 'function' ? getComputedStyle(bgHost).backgroundColor : '';
      if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
        fctx.fillStyle = bg;
        fctx.fillRect(0, 0, copy.width, copy.height);
      }
      fctx.drawImage(src, 0, 0);
      S.frozenCanvas = copy;
      S.frozenWidthPt = s.width || src.clientWidth || src.width;
      S.frozenHeightPt = s.height || (s.width ? s.width * (src.height / src.width) : src.height);
    } catch {
      S.frozenCanvas = null;
    }
  }

  function paintCrop(node, canvas) {
    const rect = node.screenRect;
    if (!rect || !(rect.width > 0.5 && rect.height > 0.5)) return 'zero size or unplaced';
    if (node.hidden) return 'hidden view';
    if (!S.frozenCanvas || !S.frozenWidthPt || !S.frozenHeightPt) return 'no rendered frame yet';
    const scaleX = S.frozenCanvas.width / S.frozenWidthPt;
    const scaleY = S.frozenCanvas.height / S.frozenHeightPt;
    const sx = Math.max(0, Math.floor(rect.left * scaleX));
    const sy = Math.max(0, Math.floor(rect.top * scaleY));
    const ex = Math.min(S.frozenCanvas.width, Math.ceil((rect.left + rect.width) * scaleX));
    const ey = Math.min(S.frozenCanvas.height, Math.ceil((rect.top + rect.height) * scaleY));
    const sw = ex - sx, sh = ey - sy;
    if (!(sw > 0 && sh > 0)) return 'outside visible screen';
    const css = fitBox(rect.width, rect.height, DETAIL_W, DETAIL_H);
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(css.width * dpr));
    canvas.height = Math.max(1, Math.round(css.height * dpr));
    canvas.style.width = `${css.width}px`;
    canvas.style.height = 'auto';
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(S.frozenCanvas, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return null;
  }

  // ---- Click-to-inspect on the device screen ---------------------------------------------------------------

  function hitTestNodeAt(ptX, ptY) {
    // Deepest placed node containing (ptX, ptY), preferring smallest area on ties.
    let best = null;
    let bestScore = Infinity;
    for (const n of S.all) {
      if (!n.placed || !n.screenRect) continue;
      const r = n.screenRect;
      if (ptX >= r.left && ptX <= r.left + r.width && ptY >= r.top && ptY <= r.top + r.height) {
        const area = r.width * r.height;
        const score = area - n.depth * 0.5;
        if (score < bestScore) { bestScore = score; best = n; }
      }
    }
    return best;
  }

  function eventToPoints(e) {
    const s = getScreen();
    if (!s?.canvas || !s.width) return null;
    const r = s.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const k = s.width / r.width;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  }

  function onCanvasMove(e) {
    if (!S.picking) return;
    const pt = eventToPoints(e);
    if (!pt) return;
    const hit = hitTestNodeAt(pt.x, pt.y);
    if (hit?.screenRect) paintHighlightBox(hit.screenRect, { hover: true });
    else clearHighlight(true);
  }

  function onCanvasPick(e) {
    if (!S.picking) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = eventToPoints(e);
    setPicking(false);
    if (!pt) return;
    const hit = hitTestNodeAt(pt.x, pt.y);
    if (!hit) return;
    // Expand ancestors of hit so it's visible in the tree
    let p = hit.parentKey;
    while (p) { S.collapsed.delete(p); p = S.byKey.get(p)?.parentKey ?? null; }
    S.selectedKey = hit.key;
    renderTreeAndDetails({ scrollSelected: true });
  }

  function setPicking(on) {
    const next = !!on && S.running && S.all.length > 0;
    if (S.picking === next) return;
    S.picking = next;
    pickBtn.setAttribute('aria-pressed', String(next));
    const canvas = getScreen()?.canvas;
    if (canvas) {
      if (next) {
        canvas.style.cursor = 'crosshair';
        canvas.addEventListener('pointermove', onCanvasMove, true);
        canvas.addEventListener('pointerdown', onCanvasPick, true);
      } else {
        canvas.style.cursor = '';
        canvas.removeEventListener('pointermove', onCanvasMove, true);
        canvas.removeEventListener('pointerdown', onCanvasPick, true);
        clearHighlight(true);
      }
    }
  }

  // ---- Details Pane ----------------------------------------------------------------------------------------

  function detailRowsOf(node) {
    const rows = [];
    const kindLabel = node.kind === 'swiftui-app' ? 'SwiftUI App View'
      : node.kind === 'swiftui-mod' ? 'SwiftUI Modifier'
      : node.source === 'swiftui' ? 'SwiftUI Component'
      : node.source === 'uikit' ? 'UIKit View'
      : 'Rendered Element';
    rows.push(['Source', kindLabel]);
    if (node.swiftType && node.swiftType !== node.name) rows.push(['Swift type', node.swiftType]);
    else if (node.fullClassName && node.fullClassName !== node.name) rows.push(['Class', node.fullClassName]);
    if (node.module) rows.push(['Module', node.module]);
    if (node.controller) rows.push(['Controller', node.controller]);
    if (node.screenRect) {
      const r = node.screenRect;
      rows.push(['Frame (screen)', `(${fmt(r.left)}, ${fmt(r.top)}) · ${fmt(r.width)} × ${fmt(r.height)} pt`]);
      rows.push(['Bounds', `[${fmt(r.left)}, ${fmt(r.top)}] – [${fmt(r2(r.left + r.width))}, ${fmt(r2(r.top + r.height))}] pt`]);
    }
    if (node.frame && (!node.screenRect || node.frame[0] !== node.screenRect.left || node.frame[1] !== node.screenRect.top)) {
      rows.push(['Local frame', `(${node.frame.map(fmt).join(', ')})`]);
    }
    if (node.text) rows.push(['Text', `"${node.text}"`]);
    if (node.imageName) rows.push([node.isSymbol ? 'SF Symbol' : 'Image', node.imageName]);
    if (node.detail) rows.push(['Detail', node.detail]);
    if (node.modifiers?.length) rows.push(['Modifiers', node.modifiers.map((m) => `.${m}`).join('  ')]);
    if (node.state?.length) rows.push(['State / Props', node.state.join(', ')]);
    if (node.hidden) rows.push(['Visibility', 'hidden']);
    if (node.alpha !== undefined && node.alpha !== 1) rows.push(['Opacity', fmt(node.alpha)]);
    rows.push(['Hierarchy', `depth ${node.depth} · ${node.children.length} child${node.children.length === 1 ? '' : 'ren'}`]);
    if (node.handle) rows.push(['Handle', node.handle]);
    if (node.note) rows.push(['Note', node.note]);
    return rows;
  }

  function renderDetails(pane, node) {
    if (!pane) return;
    if (!node) {
      pane.replaceChildren(el('p', 'logcat-empty', 'Click a component in the tree (or use Inspect on the screen) to see its crop and properties.'));
      return;
    }
    const head = el('div', 'ci-detail-head');
    const title = el('h4', '', node.name);
    const badge = kindBadgeOf(node);
    head.append(title, el('span', badge.cls, badge.label));

    const openTarget = node.kind === 'swiftui-app'
      ? node.fullClassName
      : (node.controller || (node.source === 'uikit' && !node.className.startsWith('UI') && !node.className.startsWith('_UI') ? node.className : null));
    if (openTarget && onOpenClass) {
      const btn = el('button', 'cb-button ci-open-code', 'Open in Code →');
      btn.type = 'button';
      btn.title = `Open ${openTarget} in the Code tab to inspect methods and set breakpoints`;
      btn.addEventListener('click', () => onOpenClass(openTarget));
      head.append(btn);
    }

    const canvas = el('canvas', 'ci-detail-image');
    const noteEl = el('p', 'ci-noimage');
    const problem = paintCrop(node, canvas);
    if (problem) { canvas.hidden = true; noteEl.textContent = `No crop: ${problem}`; }
    else { noteEl.hidden = true; }

    const dl = el('dl', 'ci-props');
    for (const [k, v] of detailRowsOf(node)) {
      dl.append(el('dt', '', k), el('dd', '', String(v ?? '—')));
    }
    pane.replaceChildren(head, canvas, noteEl, dl);
  }

  // ---- Tree Rendering & Selection --------------------------------------------------------------------------

  function selectKey(key, { focus = false, scroll = false } = {}) {
    const node = S.byKey.get(key) ?? null;
    S.selectedKey = node ? key : null;
    const rows = [...body.querySelectorAll('.ci-row')];
    for (const row of rows) {
      const on = row._key === S.selectedKey;
      row.classList.toggle('selected', on);
      row.setAttribute('aria-selected', String(on));
      row.tabIndex = on ? 0 : -1;
      if (on && focus) row.focus({ preventScroll: !scroll });
      if (on && scroll) row.scrollIntoView?.({ block: 'nearest' });
    }
    const details = body.querySelector('.ci-details');
    renderDetails(details, node);
    clearHighlight(true);
    if (node?.placed && node.screenRect) paintHighlightBox(node.screenRect);
    else clearHighlight();
  }

  function renderTreeRow(node) {
    const row = el('div', 'ci-row ci-view');
    row._key = node.key;
    row.tabIndex = node.key === S.selectedKey ? 0 : -1;
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-level', String(node.depth + 1));
    row.setAttribute('aria-selected', String(node.key === S.selectedKey));
    row.style.setProperty('--ci-depth', String(Math.min(node.depth, 24)));
    if (node.key === S.selectedKey) row.classList.add('selected');
    if (node.hidden) row.classList.add('is-hidden');
    if (node.kind === 'swiftui-app') row.classList.add('is-app-view');

    const hasKids = node.children.length > 0;
    const isCollapsed = S.collapsed.has(node.key);
    const twist = el('span', 'ci-twist', hasKids ? (isCollapsed ? '▸' : '▾') : '');
    if (hasKids) {
      row.setAttribute('aria-expanded', String(!isCollapsed));
      twist.addEventListener('click', (e) => {
        e.stopPropagation();
        if (S.collapsed.has(node.key)) S.collapsed.delete(node.key);
        else S.collapsed.add(node.key);
        renderTreeAndDetails();
      });
    }

    const nameEl = el('span', `ci-name ci-class${node.kind === 'swiftui-app' ? ' is-app' : ''}`, node.name);
    row.append(twist, nameEl);

    if (node.controller) row.append(el('span', 'ci-vc', `‹${node.controller}›`));
    if (node.text) row.append(el('span', 'ci-text', `"${node.text.length > 48 ? `${node.text.slice(0, 48)}…` : node.text}"`));
    else if (node.imageName) row.append(el('span', 'ci-text', `${node.isSymbol ? 'SF ' : ''}"${node.imageName}"`));
    else if (node.detail) row.append(el('span', 'ci-flag', node.detail));
    if (node.hidden) row.append(el('span', 'ci-flag', 'hidden'));

    const badge = kindBadgeOf(node);
    const sizeText = node.screenRect ? `${Math.round(node.screenRect.width)}×${Math.round(node.screenRect.height)}` : '';
    const kindMeta = el('small', 'ci-kind', sizeText ? `${badge.label} · ${sizeText}` : badge.label);
    row.append(kindMeta);

    row.title = node.swiftType || node.fullClassName || node.name;
    row.addEventListener('click', () => selectKey(node.key, { focus: true }));
    row.addEventListener('mouseenter', () => { if (node.screenRect) paintHighlightBox(node.screenRect, { hover: true }); });
    row.addEventListener('mouseleave', () => clearHighlight(true));
    row.addEventListener('focus', () => { if (node.screenRect && node.key !== S.selectedKey) paintHighlightBox(node.screenRect, { hover: true }); });
    row.addEventListener('blur', () => clearHighlight(true));
    row.addEventListener('keydown', (e) => {
      const rows = [...body.querySelectorAll('.ci-row')];
      const at = rows.indexOf(row);
      if (e.key === 'ArrowDown' && rows[at + 1]) { e.preventDefault(); selectKey(rows[at + 1]._key, { focus: true, scroll: true }); }
      else if (e.key === 'ArrowUp' && rows[at - 1]) { e.preventDefault(); selectKey(rows[at - 1]._key, { focus: true, scroll: true }); }
      else if (e.key === 'Home' && rows[0]) { e.preventDefault(); selectKey(rows[0]._key, { focus: true, scroll: true }); }
      else if (e.key === 'End' && rows.length) { e.preventDefault(); selectKey(rows[rows.length - 1]._key, { focus: true, scroll: true }); }
      else if (e.key === 'ArrowRight' && hasKids) {
        e.preventDefault();
        if (S.collapsed.has(node.key)) { S.collapsed.delete(node.key); renderTreeAndDetails(); selectKey(node.key, { focus: true }); }
        else if (rows[at + 1]) selectKey(rows[at + 1]._key, { focus: true, scroll: true });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (hasKids && !S.collapsed.has(node.key)) { S.collapsed.add(node.key); renderTreeAndDetails(); selectKey(node.key, { focus: true }); }
        else if (node.parentKey) selectKey(node.parentKey, { focus: true, scroll: true });
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault(); selectKey(node.key, { focus: true });
      }
    });
    return row;
  }

  function rebuildNormalized() {
    if (!S.raw) { S.roots = []; S.flat = []; S.all = []; S.byKey = new Map(); S.screenKind = 'empty'; return; }
    S.roots = buildUnifiedTree({
      uikitWindows: S.raw.uikit?.windows ?? [],
      swiftuiRoot: S.raw.swiftuiRoot,
      hostingTrees: S.raw.hostingTrees,
      frame: S.raw.frame,
      fullTree: fullTreeBox.checked,
    });
    const needle = filter.value.trim().toLowerCase();
    const res = flattenTree(S.roots, S.collapsed, needle);
    S.flat = res.flat;
    S.all = res.all;
    S.byKey = res.byKey;
    S.screenKind = screenKindOf(S.all, S.raw.uikit?.windows, S.raw.swiftuiRoot);
  }

  function renderTreeAndDetails({ scrollSelected = false } = {}) {
    if (!S.raw) { render(); return; }
    const needle = filter.value.trim().toLowerCase();
    const res = flattenTree(S.roots, S.collapsed, needle);
    S.flat = res.flat;
    S.all = res.all;
    S.byKey = res.byKey;

    const appViews = S.all.filter((n) => n.kind === 'swiftui-app').length;
    const swiftuiCount = S.all.filter((n) => n.source === 'swiftui').length;
    const uikitCount = S.all.filter((n) => n.source === 'uikit').length;
    const renderedCount = S.all.filter((n) => n.source === 'rendered').length;

    const status = el('p', 'ci-status');
    const parts = [`Screen: ${SCREEN_LABELS[S.screenKind]}`];
    if (S.screenKind === 'swiftui') {
      parts.push(`${fullTreeBox.checked ? 'full tree' : 'components'}: ${swiftuiCount} SwiftUI${appViews ? ` (${appViews} app view${appViews === 1 ? '' : 's'})` : ''}`);
    } else if (S.screenKind === 'mixed') {
      parts.push(`${uikitCount} UIKit · ${swiftuiCount} SwiftUI${appViews ? ` (${appViews} app)` : ''}`);
    } else if (S.screenKind === 'uikit') {
      const wc = S.raw.uikit?.windows?.length ?? 0;
      parts.push(`${wc} window${wc === 1 ? '' : 's'}, ${uikitCount} view${uikitCount === 1 ? '' : 's'}`);
    } else if (renderedCount) {
      parts.push(`${renderedCount} rendered element${renderedCount === 1 ? '' : 's'}`);
    }
    if (S.raw.ms !== undefined) parts.push(`captured in ${S.raw.ms} ms`);
    if (needle) parts.push(`${S.flat.length} match "${filter.value.trim()}"`);
    if (S.raw.swiftuiRoot?.paused) parts.push('debugger paused (showing rendered fallback)');
    status.textContent = parts.join(' · ');

    const split = el('div', 'ci-split');
    const tree = el('div', 'ci-tree');
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', 'Screen components');
    if (S.flat.length) {
      tree.append(...S.flat.map(renderTreeRow));
    } else {
      tree.append(el('p', 'logcat-empty', S.all.length ? `No component matches "${filter.value.trim()}".` : 'No visible components captured yet.'));
    }

    const details = el('div', 'ci-details');
    split.append(tree, details);
    body.replaceChildren(status, split);

    // Count pill in tab header
    if (S.screenKind === 'swiftui') setCount(`SwiftUI · ${swiftuiCount}`);
    else if (S.screenKind === 'mixed') setCount(`UIKit + SwiftUI · ${uikitCount + swiftuiCount}`);
    else if (S.screenKind === 'uikit') setCount(`${uikitCount} view${uikitCount === 1 ? '' : 's'}`);
    else if (renderedCount) setCount(`${renderedCount} element${renderedCount === 1 ? '' : 's'}`);
    else setCount('empty');

    copyBtn.disabled = !S.all.length;
    pickBtn.disabled = !S.all.length;

    const firstRow = tree.querySelector('.ci-row');
    if (S.selectedKey && S.byKey.has(S.selectedKey)) {
      selectKey(S.selectedKey, { scroll: scrollSelected });
    } else {
      S.selectedKey = null;
      if (firstRow) firstRow.tabIndex = 0;
      renderDetails(details, null);
      clearHighlight();
    }
  }

  function render() {
    clearHighlight();
    const engine = getEngine();
    copyBtn.disabled = true;
    pickBtn.disabled = true;
    if (S.error) { body.replaceChildren(el('p', 'cp-note ci-status', S.error)); setCount('error'); return; }
    if (!engine) {
      body.replaceChildren(el('p', 'logcat-empty', 'Open and run an app to inspect its SwiftUI and UIKit layout hierarchy.'));
      setCount(S.ended ? 'ended' : 'no app');
      return;
    }
    if (!S.running) {
      body.replaceChildren(el('p', 'logcat-empty', S.ended ? 'The app has ended. Run it again to inspect its layout.' : 'Run the app and press Capture to inspect its layout.'));
      setCount(S.ended ? 'ended' : 'not running');
      return;
    }
    if (!S.raw) {
      const msg = !S.busy
        ? 'Press Capture to inspect the current SwiftUI and UIKit hierarchy.'
        : S.progress
          ? `Scanning UIKit windows: ${S.progress.scanned} blocks, ${S.progress.windows} window${S.progress.windows === 1 ? '' : 's'}…`
          : 'Capturing the layout hierarchy…';
      body.replaceChildren(el('p', 'logcat-empty', msg));
      setCount(S.busy ? 'capturing…' : 'ready');
      return;
    }
    renderTreeAndDetails();
  }

  async function refresh({ full = false } = {}) {
    const engine = getEngine();
    if (!root.open || !engine || !S.running) { render(); return; }
    if (S.busy) { S.pending = true; return; }
    S.busy = true;
    S.error = null;
    captureBtn.disabled = true;
    if (!S.raw) render();
    const t0 = performance.now();
    try {
      S.progress = null;
      const frame = getFrame();
      let swiftuiRoot = null;
      let uikit = { windows: [], scan: { scanned: 0, done: true, pages: 0, ms: 0, reused: false }, truncated: false };
      const hostingTrees = new Map();

      if (typeof engine.pluginQuery === 'function') {
        // 1. Fast on-demand SwiftUI App root query (< 5 ms if SwiftUI App.main host is active)
        try {
          const sr = await engine.pluginQuery('swiftuiTree', {});
          swiftuiRoot = sr?.value ?? sr ?? null;
        } catch {
          swiftuiRoot = null;
        }

        // 2. If not a pure SwiftUI App.main host (or full refresh requested without SwiftUI roots), scan UIKit windows
        const hasSwiftUIAppRoot = !!(swiftuiRoot?.roots?.length);
        if (!hasSwiftUIAppRoot) {
          uikit = await fetchViewTree((q, a) => engine.pluginQuery(q, a), {
            known: full ? null : S.known,
            onPage: (p) => { S.progress = p; if (!S.raw) render(); },
          });
          if (!uikit.scan.reused) {
            S.scanInfo = uikit.scan;
            S.known = uikit.scan.done ? uikit.windows.map((w) => w.handle) : null;
          }
          // 3. For any UIHostingController / _LabHostingView in the UIKit tree, query its real SwiftUI component tree!
          const hostHandles = [];
          const findHosts = (n) => {
            if (!n) return;
            if (n.handle && SWIFTUI_HOST.test(`${n.className} ${n.controller ?? ''}`)) hostHandles.push(n.handle);
            for (const c of n.children ?? []) findHosts(c);
          };
          for (const w of uikit.windows) findHosts(w);
          for (const h of hostHandles.slice(0, 8)) {
            try {
              const hr = await engine.pluginQuery('swiftuiTree', { hostingView: h });
              const hv = hr?.value ?? hr;
              if (hv?.roots?.length) hostingTrees.set(h, hv);
            } catch { /* fallback to renderedHierarchyOf */ }
          }
        }
      }

      freezeScreenCanvas();
      S.raw = {
        uikit,
        swiftuiRoot,
        hostingTrees,
        frame,
        capturedAt: new Date().toISOString(),
        ms: Math.round(performance.now() - t0),
      };
      rebuildNormalized();
    } catch (e) {
      S.raw = null;
      S.known = null;
      S.error = e?.code === 'no-app' ? null : `Could not inspect layout: ${e?.message ?? e}${e?.code ? ` (${e.code})` : ''}`;
      if (e?.code === 'no-app') S.running = false;
    } finally {
      S.busy = false;
      captureBtn.disabled = false;
      S.lastAt = performance.now();
      render();
      if (S.pending) { S.pending = false; schedule(); }
    }
  }

  function schedule() {
    if (!root.open || !S.running || !followBox.checked || S.timer) return;
    const wait = Math.max(0, autoRefreshMs - (performance.now() - S.lastAt));
    S.timer = setTimeout(() => { S.timer = 0; refresh(); }, wait);
  }

  captureBtn.addEventListener('click', () => refresh({ full: true }));
  pickBtn.addEventListener('click', () => setPicking(!S.picking));
  filter.addEventListener('input', () => renderTreeAndDetails());
  fullTreeBox.addEventListener('change', () => {
    if (S.raw) {
      S.collapsed.clear();
      S.selectedKey = null;
      rebuildNormalized();
      renderTreeAndDetails();
    }
  });
  copyBtn.addEventListener('click', async () => {
    if (!S.raw) return;
    const prev = copyBtn.textContent;
    try {
      const json = exportTreeJSON({ capturedAt: S.raw.capturedAt, screenKind: S.screenKind, roots: S.roots });
      await navigator.clipboard.writeText(json);
      copyBtn.textContent = 'Copied';
    } catch {
      copyBtn.textContent = 'Failed';
    }
    setTimeout(() => { copyBtn.textContent = prev; }, 1600);
  });
  root.addEventListener('toggle', () => {
    if (root.open) refresh();
    else { setPicking(false); clearHighlight(); }
  });

  render();

  return {
    setRunning(v) {
      S.running = !!v;
      S.known = null;
      S.scanInfo = null;
      if (S.running) { S.ended = false; S.raw = null; S.error = null; }
      else { S.ended = true; setPicking(false); }
      clearTimeout(S.timer); S.timer = 0;
      render();
      if (S.running && root.open) refresh();
    },
    setApp() {
      S.running = false; S.ended = false; S.raw = null; S.error = null; S.known = null; S.scanInfo = null;
      S.collapsed.clear(); S.selectedKey = null; setPicking(false);
      render();
    },
    frameArrived() { if (root.open && S.running && followBox.checked) schedule(); },
    refresh,
    get tree() { return S.raw?.uikit ?? null; },
    get state() { return S; },
  };
}
