// The device services on the page (services/HOST-CONTRACT.md): the permission prompts (a lab alert over the app's screen with the app's own purpose string and the options the framework gives; the
// page never answers for the person), the person's stored choices per app (shown and editable in Controls › Device › Permissions), the notifications the app presents (a banner with the app's
// actions; a click on it, an action or the close button is the person's response), and the services' own reports (listed with the network log). Everything is traced.
export const CODES = [[0, 'Not determined'], [1, 'Restricted'], [2, 'Denied'], [3, 'Authorized'], [4, 'Authorized when in use'], [5, 'Provisional'], [6, 'Ephemeral']];
const SERVICES = [['location', 'Location'], ['notifications', 'Notifications'], ['tracking', 'Tracking (ATT)']];
const codeOf = (v) => (v === null || v === undefined ? 0 : typeof v === 'object' ? Number(v.code) : Number(v));
const NOTIFICATION_OPTIONS = ['alert', 'badge', 'sound'];

/** What the prompt says and offers for a service: { title, message, buttons: [{ label, value, once?, primary? }] } (HOST-CONTRACT.md: detail.options are the framework's own option names). */
export function promptFor(service, detail = {}, app = 'The app') {
  const options = Array.isArray(detail.options) ? detail.options : [], message = detail.usageDescription ?? '';
  if (service === 'tracking') {
    const names = { denied: ['Ask App Not to Track', 2], authorized: ['Allow', 3] };
    return { title: `Allow “${app}” to track your activity across other companies’ apps and websites?`, message, buttons: (options.length ? options : ['denied', 'authorized']).filter((o) => names[o]).map((o) => ({ label: names[o][0], value: names[o][1], id: o, primary: o === detail.default })) };
  }
  if (service === 'location') {
    const names = { allowOnce: ['Allow Once', 4, true], whenInUse: ['Allow While Using App', 4], always: ['Allow Always', 3], denied: ["Don't Allow", 2] };
    return { title: `Allow “${app}” to use your location?`, message, buttons: (options.length ? options : ['whenInUse', 'denied']).filter((o) => names[o]).map((o) => ({ label: names[o][0], value: names[o][1], once: !!names[o][2], id: o })) };
  }
  if (service === 'notifications') {
    const granted = options.filter((o) => NOTIFICATION_OPTIONS.includes(o));
    return { title: `“${app}” Would Like to Send You Notifications`, message: message || 'Notifications may include alerts, sounds, and icon badges.', buttons: [{ label: "Don't Allow", value: 2, id: 'denied' }, { label: 'Allow', value: { code: 3, options: granted.length ? granted : options }, id: 'allow', primary: true }] };
  }
  return { title: `“${app}” asks for ${service}`, message, buttons: [{ label: "Don't Allow", value: 2, id: 'denied' }, { label: 'Allow', value: 3, id: 'allow' }] };
}

export function createServicesUI({ container, panel = null, answer = () => {}, respond = () => {}, edit = () => {}, note = () => {} }) {
  const queue = []; let current = null, stored = {}, runOnly = {}, log = [];   // log: the services' events of this run
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const showNext = () => {
    if (current || !queue.length) return; const m = queue.shift(), p = promptFor(m.service, m.detail, m.detail?.app ?? m.app);
    const back = el('div', 'sys-alert-back'), box = el('div', 'sys-alert'); box.setAttribute('role', 'alertdialog'); box.dataset.service = m.service;
    box.append(el('div', 'sys-alert-title', p.title)); if (p.message) box.append(el('div', 'sys-alert-message', p.message));
    const row = el('div', 'sys-alert-buttons');
    for (const b of p.buttons) { const btn = el('button', b.primary ? 'primary' : '', b.label); btn.dataset.choice = b.id ?? ''; btn.addEventListener('click', () => { back.remove(); current = null; note(`permission prompt #${m.id} (${m.service}): you chose “${b.label}”${b.once ? ' (this run only)' : ''}`); answer({ id: m.id, value: b.value, once: !!b.once }); showNext(); }); row.append(btn); }
    box.append(row); back.append(box); container.append(back); current = back;
    note(`permission prompt #${m.id} (${m.service}) shown over the app: ${p.title}${p.message ? ` — “${p.message}”` : ''}; options ${p.buttons.map((b) => b.label).join(' / ')}`);
  };
  const delivered = [];
  const renderPanel = () => {
    if (!panel) return; panel.replaceChildren();
    for (const [service, name] of SERVICES) {
      const row = el('div', 'perm-row'), label = el('label', '', name); label.htmlFor = `svc-${service}`; label.append(el('small', '', `device service “${service}”${runOnly[service] !== undefined ? ' · this run: ' + (CODES.find(([c]) => c === codeOf(runOnly[service]))?.[1] ?? '') : ''}`));
      const sel = el('select'); sel.id = `svc-${service}`; for (const [c, t] of CODES) { const o = el('option', '', t); o.value = String(c); sel.append(o); } sel.value = String(codeOf(stored[service]));
      sel.addEventListener('change', () => { const c = Number(sel.value), prev = stored[service]; const value = c === 0 ? null : (typeof prev === 'object' && prev && c === codeOf(prev) ? prev : c); note(`stored choice for ${service}: set to ${CODES.find(([k]) => k === c)[1]} in Controls`); edit({ service, value }); });
      row.append(label, sel); panel.append(row);
    }
    if (delivered.length) { const p = el('p', 'cp-note', `Notifications presented this run: ${delivered.map((d) => `${d.id} (${d.result})`).join(', ')}`); panel.append(p); }
  };
  return {
    prompt(m) { queue.push(m); showNext(); },
    setStored(s) { stored = s?.stored ?? s ?? {}; runOnly = s?.runOnly ?? {}; renderPanel(); },
    notification(n) {
      const entry = { id: n.id, result: 'shown' }; delivered.push(entry);
      const finish = (action, text) => { entry.result = action; b.remove(); note(`notification “${n.id}”: you chose ${action === 'default' ? 'to open it' : action === 'dismiss' ? 'to dismiss it' : `the action “${action}”`}${text ? ` with the text “${text}”` : ''}`); respond({ id: n.id, action, text }); renderPanel(); };
      const b = el('div', 'sys-banner'); b.setAttribute('role', 'alert'); b.dataset.notification = n.id;
      const body = el('div', 'sys-banner-body'); body.append(el('strong', '', n.title ?? n.id)); if (n.subtitle) body.append(el('div', '', n.subtitle)); if (n.body) body.append(el('div', '', n.body)); body.addEventListener('click', () => finish('default')); b.append(body);
      for (const a of n.actions ?? []) { const btn = el('button', '', a.title ?? a.identifier); btn.dataset.action = a.identifier; btn.addEventListener('click', () => { if (a.textInput || a.textInputButtonTitle !== undefined) { const t = prompt(a.textInputPlaceholder ?? 'Text', ''); if (t === null) return; finish(a.identifier, t); } else finish(a.identifier); }); b.append(btn); }
      const close = el('button', 'sys-banner-close', 'Dismiss'); close.addEventListener('click', () => finish('dismiss')); b.append(close);
      note(`notification “${n.id}” presented (${[n.presentation?.banner && 'banner', n.presentation?.list && 'list', n.presentation?.sound && 'sound', n.presentation?.badge && 'badge'].filter(Boolean).join(', ') || 'no presentation'}): ${n.title ?? ''} ${n.body ?? ''}`);
      if (n.presentation?.banner !== false) container.append(b); else { entry.result = 'listed only'; renderPanel(); }
      renderPanel();
    },
    event(e) { log.push(e); if (log.length > 400) log.shift(); },
    clear() { for (const b of container.querySelectorAll('.sys-alert-back, .sys-banner')) b.remove(); queue.length = 0; current = null; log = []; delivered.length = 0; },
    get log() { return log; },
    /** Lines for the diagnostics summary. */
    summaryLines() {
      const lines = [], by = (k) => log.filter((e) => e.kind === k);
      const asked = by('permission-request'), answers = by('permission-answer'), status = by('permission-status');
      if (asked.length || status.length) lines.push(`device services: ${asked.length} permission request${asked.length === 1 ? '' : 's'} shown to the person${asked.length ? ` (${asked.map((e, i) => `${e.service}${answers[i] ? ` -> ${answers[i].status}` : ' (unanswered)'}`).join('; ')})` : ''}; ${status.length} status reads; nothing is pre-granted`);
      if (by('notification-presented').length) lines.push(`notifications presented: ${by('notification-presented').map((e) => e.id).join(', ')}; responses: ${by('notification-response').map((e) => `${e.id}=${e.action}`).join(', ') || 'none'}`);
      const kc = log.filter((e) => /^keychain:/.test(e.kind)); if (kc.length) lines.push(`keychain: ${kc.map((e) => e.kind.replace('keychain:', '')).join(', ')} (kept per app beside the container; removed with the app's data)`);
      const other = log.filter((e) => ['captive-network', 'nw-connection', 'advertising-identifier', 'devicecheck', 'unsupported', 'terminated'].includes(e.kind)); if (other.length) lines.push(`services reports: ${other.slice(0, 12).map((e) => `${e.kind}${e.text ? ` (${e.text})` : ''}`).join('; ')}`);
      return lines;
    },
  };
}
