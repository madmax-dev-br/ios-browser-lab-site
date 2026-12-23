// Controls › Network › HAR Replay panel (lib/har-replay.js): load a .har file or capture the current Network log for offline replay.
import { parseHarReplay, harDocumentFromNetlog, UNMATCHED_POLICIES, TIMING_MODES } from './har-replay.js?b=62b807821defaf0b886e7c499cf960196387a647';

export function createHarReplayPanel({ $, getEngine = () => null, getNetlogEntries = () => [], getPackage = () => 'app', trace = () => {}, onChange = () => {} }) {
  const S = {
    enabled: false,
    name: '',
    har: null,       // parsed HAR entries payload ({ entries, hosts, skipped, warnings })
    unmatched: 'passthrough',
    looseQuery: false,
    ignoreQuery: '',
    matchBody: false,
    timing: 'none',
    status: { active: false, name: '', count: 0, hits: 0, unmatched: 0, unmatchedEntries: [] },
    error: '',
    attached: false,
  };

  const render = () => {
    const summary = $('hr-summary'), statusEl = $('hr-status'), clearBtn = $('hr-clear');
    if (summary) summary.textContent = S.status.active ? `${S.status.hits} hits` : S.har ? (S.enabled ? 'armed' : 'loaded') : 'off';
    if ($('hr-enabled')) $('hr-enabled').checked = S.enabled;
    if ($('hr-unmatched')) $('hr-unmatched').value = S.unmatched;
    if ($('hr-timing')) $('hr-timing').value = S.timing;
    if ($('hr-loose')) $('hr-loose').checked = S.looseQuery;
    if ($('hr-ignore-query')) $('hr-ignore-query').value = S.ignoreQuery;
    if (clearBtn) clearBtn.disabled = !S.har && !S.status.active;
    if (!statusEl) return;
    if (S.error) {
      statusEl.textContent = `HAR replay error: ${S.error}`;
      statusEl.dataset.state = 'error';
      return;
    }
    if (S.status.active) {
      const unmatchedText = S.status.unmatched ? `, ${S.status.unmatched} unmatched` : '';
      statusEl.textContent = `Active: "${S.status.name}" (${S.status.count} entries, ${S.status.hits} hit${S.status.hits === 1 ? '' : 's'}${unmatchedText}, policy: ${S.status.unmatchedPolicy ?? S.unmatched}).`;
      statusEl.dataset.state = 'ok';
      return;
    }
    if (S.har) {
      statusEl.textContent = S.enabled
        ? `Armed "${S.name}" (${S.har.entries.length} entries): will replay offline as soon as an app runs.`
        : `Loaded "${S.name}" (${S.har.entries.length} entries${S.har.skipped ? `, ${S.har.skipped} skipped` : ''}). Turn on "Enable HAR replay" to serve requests offline.`;
      statusEl.dataset.state = S.enabled ? 'ok' : '';
      return;
    }
    statusEl.textContent = 'No HAR loaded. Load a .har file or capture the current Network log.';
    statusEl.dataset.state = '';
  };

  const configPayload = () => (!S.enabled || !S.har) ? { enabled: false } : {
    enabled: true,
    name: S.name || 'recording.har',
    entries: S.har.entries,
    unmatched: UNMATCHED_POLICIES.includes(S.unmatched) ? S.unmatched : 'passthrough',
    looseQuery: S.looseQuery,
    ignoreQuery: S.ignoreQuery,
    matchBody: S.matchBody,
    timing: TIMING_MODES.includes(S.timing) ? S.timing : 'none',
  };

  async function apply() {
    const engine = getEngine();
    if (!engine?.worker || typeof engine.setHarReplay !== 'function') {
      S.status = { active: false, name: S.name, count: S.har?.entries?.length ?? 0, hits: 0, unmatched: 0, unmatchedPolicy: S.unmatched, looseQuery: S.looseQuery, timing: S.timing, unmatchedEntries: [] };
      render();
      onChange(S.status);
      return S.status;
    }
    try {
      const next = await engine.setHarReplay(configPayload());
      if (next?.error) {
        S.error = next.error;
        S.status = { active: false, name: '', count: 0, hits: 0, unmatched: 0, unmatchedEntries: [] };
      } else {
        S.error = '';
        S.status = next ?? { active: false, name: '', count: 0, hits: 0, unmatched: 0, unmatchedEntries: [] };
      }
    } catch (error) {
      S.error = String(error?.message ?? error);
    }
    render();
    onChange(S.status);
    return S.status;
  }

  async function loadHarInput(input, { name = 'recording.har', enabled = true, unmatched, looseQuery, ignoreQuery, matchBody, timing } = {}) {
    const parsed = parseHarReplay(input);
    if (!parsed.ok) {
      S.error = parsed.error;
      render();
      return { ok: false, error: parsed.error };
    }
    S.error = '';
    S.name = String(name || 'recording.har').slice(0, 160);
    S.har = parsed;
    S.enabled = enabled !== false;
    if (UNMATCHED_POLICIES.includes(unmatched)) S.unmatched = unmatched;
    if (typeof looseQuery === 'boolean') S.looseQuery = looseQuery;
    if (ignoreQuery !== undefined) S.ignoreQuery = Array.isArray(ignoreQuery) ? ignoreQuery.join(', ') : String(ignoreQuery ?? '');
    if (typeof matchBody === 'boolean') S.matchBody = matchBody;
    if (TIMING_MODES.includes(timing)) S.timing = timing;
    trace(`HAR replay: loaded "${S.name}" (${parsed.entries.length} entries${parsed.skipped ? `, ${parsed.skipped} skipped` : ''})`);
    const status = await apply();
    return { ok: true, status, skipped: parsed.skipped, warnings: parsed.warnings };
  }

  async function captureFromNetlog(options = {}) {
    const pkg = getPackage();
    const doc = harDocumentFromNetlog(getNetlogEntries(), { packageName: pkg, redactSensitive: options.redactSensitive !== false });
    return loadHarInput(doc, { name: options.name ?? `captured-${pkg || 'app'}.har`, enabled: options.enabled !== false, unmatched: options.unmatched, looseQuery: options.looseQuery, ignoreQuery: options.ignoreQuery, matchBody: options.matchBody, timing: options.timing });
  }

  async function clear() {
    S.enabled = false;
    S.har = null;
    S.name = '';
    S.error = '';
    trace('HAR replay: cleared');
    return apply();
  }

  /** Unified MCP setter: accepts { clear, capture, har, name, enabled, unmatched, looseQuery, ignoreQuery, matchBody, timing }. */
  async function set(args = {}) {
    if (args.clear === true) return { ok: true, status: await clear() };
    if (args.capture === true) return captureFromNetlog(args);
    if (args.har !== undefined && args.har !== null && args.har !== '') return loadHarInput(args.har, args);
    if (typeof args.enabled === 'boolean') S.enabled = args.enabled;
    if (args.name !== undefined) S.name = String(args.name).slice(0, 160);
    if (UNMATCHED_POLICIES.includes(args.unmatched)) S.unmatched = args.unmatched;
    if (typeof args.looseQuery === 'boolean') S.looseQuery = args.looseQuery;
    if (args.ignoreQuery !== undefined) S.ignoreQuery = Array.isArray(args.ignoreQuery) ? args.ignoreQuery.join(', ') : String(args.ignoreQuery ?? '');
    if (typeof args.matchBody === 'boolean') S.matchBody = args.matchBody;
    if (TIMING_MODES.includes(args.timing)) S.timing = args.timing;
    return { ok: true, status: await apply() };
  }

  $('hr-enabled')?.addEventListener('change', () => { S.enabled = $('hr-enabled').checked; apply(); });
  $('hr-unmatched')?.addEventListener('change', () => { S.unmatched = $('hr-unmatched').value; apply(); });
  $('hr-timing')?.addEventListener('change', () => { S.timing = $('hr-timing').value; apply(); });
  $('hr-loose')?.addEventListener('change', () => { S.looseQuery = $('hr-loose').checked; apply(); });
  $('hr-ignore-query')?.addEventListener('change', () => { S.ignoreQuery = $('hr-ignore-query').value; apply(); });
  $('hr-clear')?.addEventListener('click', () => { clear(); });
  $('hr-capture')?.addEventListener('click', () => { captureFromNetlog(); });
  $('hr-load-btn')?.addEventListener('click', () => { $('hr-file')?.click(); });
  $('hr-file')?.addEventListener('change', async () => {
    const file = $('hr-file').files?.[0];
    $('hr-file').value = '';
    if (!file) return;
    try {
      const text = await file.text();
      await loadHarInput(text, { name: file.name, enabled: true });
    } catch (error) {
      S.error = `Could not read ${file.name}: ${error?.message ?? error}`;
      render();
    }
  });

  render();
  return {
    async attach() { S.attached = true; if (S.enabled && S.har) await apply(); else render(); },
    apply,
    set,
    updateStatus(status) { if (!status) return; S.status = status; render(); onChange(S.status); },
    loadHar: loadHarInput,
    captureFromNetlog,
    clear,
    status: () => ({ ...S.status, enabled: S.enabled, loaded: !!S.har }),
    get state() { return S; },
  };
}
