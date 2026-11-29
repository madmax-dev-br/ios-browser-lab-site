// The web sign-in sheet (ASWebAuthenticationSession): the session's URL is shown to the person over the app's screen. A browser cannot hand a custom-scheme redirect (the app's callback URL) from a page it did not
// write to this page, and the lab never reads a person's sign-in, so the sheet offers what is real: the URL in a sandboxed frame (many sign-in sites refuse to be framed: that is named), "Open in a new tab"
// (the real site, the real sign-in), and a field for the callback URL the site ended on (it must start with the scheme the app registered; anything else is refused by name). "Return to the app" hands that URL
// to the app, "Cancel" ends the session as the person's cancel. Nothing is entered for the person; everything is traced and listed in the diagnostics summary.
export function createWebAuthSheet({ container, answer = () => {}, note = () => {} }) {
  const log = [];   // { id, url, scheme, ephemeral, result }
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const host = (url) => { try { return new URL(url).host; } catch { return url; } };
  return {
    request(id, { url, scheme, ephemeral, app }) {
      const entry = { id, url, scheme, ephemeral: !!ephemeral, result: null }; log.push(entry);
      note(`web sign-in #${id} (ASWebAuthenticationSession): ${host(url)}, callback scheme ${scheme}://${ephemeral ? ', ephemeral requested (a browser tab shares the browser\'s sign-ins; the lab cannot isolate it)' : ''}; shown to you, the lab enters nothing`);
      const back = el('div', 'sys-alert-back'), box = el('div', 'sys-alert web-auth'); box.setAttribute('role', 'dialog'); box.dataset.webAuth = String(id);
      box.append(el('div', 'sys-alert-title', `“${app ?? 'The app'}” wants you to sign in with ${host(url)}`));
      box.append(el('div', 'sys-alert-message', `The app will receive the address your sign-in ends on (it starts with ${scheme}://). A frame cannot show that redirect to the lab: sign in in a new tab, then paste the address it ended on.`));
      const frame = el('iframe', 'web-auth-frame'); frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-same-origin allow-popups'); frame.referrerPolicy = 'no-referrer'; frame.title = 'The sign-in page (a sandboxed frame; some sites refuse to be framed)';
      frame.style.cssText = 'width:100%;height:220px;border:1px solid var(--line,#888);border-radius:6px;background:#fff'; if (/^https?:\/\//i.test(url)) frame.src = url; box.append(frame);
      const field = el('input', 'web-auth-callback'); field.type = 'text'; field.placeholder = `${scheme}://…`; field.setAttribute('aria-label', 'The address the sign-in ended on'); field.style.cssText = 'width:100%;margin-top:6px'; box.append(field);
      const error = el('div', 'web-auth-error'); error.style.color = 'var(--warn,#b00)'; box.append(error);
      const row = el('div', 'sys-alert-buttons'), open = el('button', '', 'Open in a new tab'), ok = el('button', 'primary', 'Return to the app'), no = el('button', '', 'Cancel');
      open.disabled = !/^https?:\/\//i.test(url); open.addEventListener('click', () => { window.open(url, '_blank', 'noopener,noreferrer'); note(`web sign-in #${id}: you opened the sign-in page in a new tab`); });
      const finish = (value, why) => { entry.result = value === null ? 'cancelled' : `callback ${scheme}://…`; note(`web sign-in #${id}: ${why}`); back.remove(); answer({ id, url: value }); };
      ok.addEventListener('click', () => { const v = field.value.trim(); if (!v.toLowerCase().startsWith(`${scheme.toLowerCase()}://`) && !v.toLowerCase().startsWith(`${scheme.toLowerCase()}:`)) { error.textContent = `That is not an address of the app's scheme (${scheme}:): it is refused, not passed on.`; note(`web sign-in #${id}: refused an address that does not start with ${scheme}:`); return; } finish(v, `you returned the callback address (${v.length} characters) to the app`); });
      no.addEventListener('click', () => finish(null, 'you cancelled (the app gets CanceledLogin)'));
      row.append(open, ok, no); box.append(row); back.append(box); container.append(back);
    },
    clear() { for (const b of container.querySelectorAll('.web-auth')) b.closest('.sys-alert-back')?.remove(); },
    reset() { log.length = 0; this.clear(); },
    summaryLines() { return log.length ? [`web sign-ins (ASWebAuthenticationSession; a sheet on the page, nothing entered for you): ${log.length}`, ...log.map((e) => `  #${e.id}: ${host(e.url)}, scheme ${e.scheme}:, ${e.ephemeral ? 'ephemeral requested, ' : ''}${e.result ?? 'waiting'}`)] : []; },
  };
}
