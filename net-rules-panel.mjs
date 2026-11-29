// Controls › Network › Endpoint mocks and Blocked calls: editing the rules of net-rules.mjs, kept per app (bundle id) in this browser's localStorage, sent to the
// engine with the network settings. Each row shows its hits in the current run (from the Network panel's entries).
import { METHODS, defaultMock, defaultBlock, validate, label } from './net-rules.mjs?b=a2f0c775ea2bfeb910e941e42044f9744c91f9a6';

const KEY = 'iosweb-net-rules-v1:';
const el = (tag, attrs = {}, text) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) if (k === 'class') n.className = v; else n.setAttribute(k, v); if (text !== undefined) n.textContent = text; return n; };

export function createNetRulesPanel({ $, onChange, getHits }) {
  let appKey = '', rules = { mocks: [], blocks: [] };
  const load = (key) => { try { const r = JSON.parse(localStorage.getItem(KEY + key) ?? 'null'); return r && Array.isArray(r.mocks) && Array.isArray(r.blocks) ? r : { mocks: [], blocks: [] }; } catch { return { mocks: [], blocks: [] }; } };
  const save = () => { try { localStorage.setItem(KEY + appKey, JSON.stringify(rules)); } catch { /* storage unavailable: the rules last for this page */ } };
  const changed = () => { save(); render(); onChange(rules); };
  const input = (value, attrs, onInput) => { const i = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', ...attrs }); i.value = value ?? ''; i.addEventListener('change', () => onInput(i.value)); return i; };
  const select = (options, value, onInput, attrs = {}) => { const s = el('select', attrs); for (const o of options) s.append(el('option', { value: o }, o)); s.value = value; s.addEventListener('change', () => onInput(s.value)); return s; };
  function row(rule, kind, list) {
    const li = el('li', { class: 'lr-row', 'data-rule-id': rule.id });
    const on = el('input', { type: 'checkbox', 'aria-label': 'Active' }); on.checked = rule.enabled !== false; on.addEventListener('change', () => { rule.enabled = on.checked; changed(); });
    const name = input(rule.name, { placeholder: kind === 'mock' ? 'Name (optional)' : 'Name (optional)', 'aria-label': 'Name' }, (v) => { rule.name = v; changed(); });
    const hits = getHits(kind, label(rule)), right = el('span', { class: 'lr-hits' }, `${hits} hit${hits === 1 ? '' : 's'}`);
    const rm = el('button', { type: 'button', class: 'cp-button' }, 'Remove'); rm.addEventListener('click', () => { list.splice(list.indexOf(rule), 1); changed(); });
    li.append(on, name, right);
    const line = el('div', { class: 'lr-wide' });
    if (kind === 'block' && rule.scope === 'host') line.append(el('span', {}, 'Host'), input(rule.host, { class: 'lr-url', placeholder: 'tracker.example.com or *.example.com', 'aria-label': 'Host' }, (v) => { rule.host = v; changed(); }));
    else line.append(select(METHODS, rule.method, (v) => { rule.method = v; changed(); }, { 'aria-label': 'Method' }), input(rule.url, { class: 'lr-url', placeholder: 'https://api.example.com/v1/* or /v1/items', 'aria-label': 'URL pattern' }, (v) => { rule.url = v; changed(); }), select(['ignore', 'exact'], rule.query, (v) => { rule.query = v; changed(); }, { 'aria-label': 'Query', title: 'Query: ignore, or exactly the pattern\'s parameters' }));
    line.append(rm); li.append(line);
    if (kind === 'mock') {
      const resp = el('div', { class: 'lr-wide' });
      const status = el('input', { type: 'number', min: '100', max: '599', 'aria-label': 'Status' }); status.value = rule.status; status.addEventListener('change', () => { rule.status = Number(status.value); changed(); });
      const ctype = (rule.headers ?? []).find((h) => /^content-type$/i.test(h.name));
      const type = input(ctype?.value ?? '', { placeholder: 'Content-Type', 'aria-label': 'Content-Type' }, (v) => { rule.headers = [...(rule.headers ?? []).filter((h) => !/^content-type$/i.test(h.name)), ...(v ? [{ name: 'Content-Type', value: v }] : [])]; changed(); });
      const delay = el('input', { type: 'number', min: '0', max: '600000', step: '50', 'aria-label': 'Delay (ms)', title: 'Delay before the answer, ms' }); delay.value = rule.delayMs ?? 0; delay.addEventListener('change', () => { rule.delayMs = Number(delay.value); changed(); });
      const contains = input(rule.bodyContains, { placeholder: 'Request body contains (optional)', 'aria-label': 'Request body contains' }, (v) => { rule.bodyContains = v; changed(); });
      resp.append(el('span', {}, 'Status'), status, type, el('span', {}, 'Delay ms'), delay, contains);
      const body = el('textarea', { 'aria-label': 'Response body', placeholder: 'Response body' }); body.value = rule.body ?? ''; body.addEventListener('change', () => { rule.body = body.value; changed(); });
      const wrap = el('div', { class: 'lr-wide' }); wrap.append(body);
      li.append(resp, wrap);
    }
    const problem = validate(rule, kind); if (problem && (rule.url || rule.host)) li.append(el('div', { class: 'lr-error', role: 'status' }, `Not applied: ${problem}`));
    return li;
  }
  function render() {
    $('em-list').replaceChildren(...rules.mocks.map((m) => row(m, 'mock', rules.mocks)));
    $('bc-list').replaceChildren(...rules.blocks.map((b) => row(b, 'block', rules.blocks)));
    const activeM = rules.mocks.filter((m) => m.enabled !== false && !validate(m, 'mock')).length, activeB = rules.blocks.filter((b) => b.enabled !== false && !validate(b, 'block')).length;
    $('em-summary').textContent = `${activeM} active`; $('bc-summary').textContent = `${activeB} active`;
    $('em-status').textContent = rules.mocks.length ? `${activeM} of ${rules.mocks.length} applied${appKey ? ` for ${appKey}` : ''}.` : 'No mocks.';
    $('bc-status').textContent = rules.blocks.length ? `${activeB} of ${rules.blocks.length} applied${appKey ? ` for ${appKey}` : ''}.` : 'No rules.';
  }
  $('em-add').addEventListener('click', () => { rules.mocks.push(defaultMock()); changed(); });
  $('bc-add-endpoint').addEventListener('click', () => { rules.blocks.push(defaultBlock('endpoint')); changed(); });
  $('bc-add-host').addEventListener('click', () => { rules.blocks.push(defaultBlock('host')); changed(); });
  render();
  return {
    /** The rules of another app (its bundle id; '' with none open). */
    setApp(key) { appKey = key ?? ''; rules = load(appKey); render(); onChange(rules); },
    get rules() { return rules; }, render,
    /** Active rules, for the diagnostics summary and the trace. */
    active() { return { mocks: rules.mocks.filter((m) => m.enabled !== false && !validate(m, 'mock')).map(label), blocks: rules.blocks.filter((b) => b.enabled !== false && !validate(b, 'block')).map(label) }; },
  };
}
