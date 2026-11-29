// Which Swift runtime a run loaded, named by the file that was mapped: the LC_UUID of the image at /usr/lib/swift/libswiftCore.dylib against the swiftrt front's records
// (runtime/swiftcore.json `known`, written by tools/sync-binary-engine.sh from swiftrt/.work/out-<variant>.json). Never an assumed label: a library nobody recorded is "unrecognized" with its UUID.
const norm = (u) => String(u ?? '').replace(/-/g, '').toLowerCase();
const isCore = (i) => /\/libswiftCore\.dylib$/.test(i.installName ?? i.path ?? '');
const isSpan = (i) => /\/libswiftCompatibilitySpan\.dylib$/.test(i.installName ?? i.path ?? '');

/** The Swift runtime of a run's mapped images: { name, uuid, known, runtimes (how many libswiftCore images are mapped), span (how many CompatibilitySpan images), problem }. null without a libswiftCore image. */
export function swiftRuntimeOf(images, record) {
  const cores = (images ?? []).filter(isCore); if (!cores.length) return null;
  const uuid = norm(cores[0].uuid), hit = (record?.known ?? []).find((k) => norm(k.uuid) === uuid) ?? null, spans = (images ?? []).filter(isSpan);
  const problem = cores.length > 1 ? `${cores.length} Swift runtimes are mapped into one process (${cores.map((c) => c.path).join(', ')})` : null;
  return { name: hit?.name ?? `unrecognized libswiftCore (LC_UUID ${uuid || 'unreadable'})`, uuid, known: !!hit, source: hit?.source ?? null, patches: hit?.patches ?? null, runtimes: cores.length, span: spans.length, problem };
}

/** The same, from the served image's own record (before any run, or when the engine sent no images). */
export function swiftRuntimeOfImage(record) {
  if (!record?.uuid) return null;
  return { name: record.name ?? `unrecognized libswiftCore (LC_UUID ${record.uuid})`, uuid: record.uuid, known: !!record.name, source: record.source ?? null, patches: record.patches ?? null, runtimes: 1, span: null, problem: null };
}

export function swiftRuntimeLine(rt, { fromRun = true, choice = null } = {}) {
  if (!rt) return null;
  return `Swift runtime: ${rt.name}; LC_UUID ${rt.uuid}${rt.source ? `; ${rt.source}${rt.patches ? `, patches ${rt.patches}` : ''}` : ''}; ${fromRun ? `${rt.runtimes} libswiftCore image${rt.runtimes === 1 ? '' : 's'} mapped${rt.span ? `, ${rt.span} libswiftCompatibilitySpan` : ''}` : "from the served image's file, before a run"}${choice && choice !== 'image' ? `; built with LAB_SWIFTCORE=${choice}` : ''}${rt.problem ? `; PROBLEM: ${rt.problem}` : ''}`;
}
