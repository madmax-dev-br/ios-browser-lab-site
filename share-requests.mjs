// UIActivityViewController: the app's share request (uikit_host_share: text and web URLs, `excluded` activity types) shown to the user as a bar on the page, like the open-URL request.
// The page never calls the browser's share sheet and sends nothing by itself: the user chooses per item "Copy" (clipboard, on click) or "Open in a new tab" (http and https links only),
// then "Done" (the app is told completed = true when at least one was chosen) or "Dismiss" (completed = false). What was requested and what the user chose go to the trace and the
// diagnostics summary.
export function createShareRequests({ answer = () => {}, note = () => {}, parent = document.body }) {
  const log = [];   // { id, items: ['text: ...', 'url: ...'], excluded, chosen: [], result }
  const clip = (s) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);
  return {
    request(id, req) {
      const items = (req?.items ?? []).map((i) => ({ type: i.type === 'url' ? 'url' : 'text', value: String(i.value ?? '') })), entry = { id, items: items.map((i) => `${i.type}: ${clip(i.value)}`), excluded: req?.excluded ?? [], chosen: [], result: 'pending' };
      log.push(entry);
      note(`share request #${id} (UIActivityViewController): ${entry.items.join('; ')}${entry.excluded.length ? `; excluded activities: ${entry.excluded.join(', ')} (the lab offers only copy and open in a new tab)` : ''}; shown to you, nothing is shared unless you choose`);
      const bar = document.createElement('div'); bar.className = 'open-url-request share-request'; bar.setAttribute('role', 'alert'); bar.dataset.shareRequest = String(id);
      const title = document.createElement('div'); title.textContent = 'The app wants to share (nothing is shared unless you choose):'; bar.append(title);
      const done = (completed) => { entry.result = completed ? `completed (${entry.chosen.join(', ')})` : 'dismissed'; note(`share request #${id}: ${entry.result}`); bar.remove(); answer({ id, completed }); };
      for (const item of items) {
        const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;width:100%';
        const text = document.createElement('span'); text.textContent = `${item.type === 'url' ? 'Link' : 'Text'}: ${item.value}`; text.style.flex = '1 1 200px'; row.append(text);
        const copy = document.createElement('button'); copy.textContent = 'Copy';
        copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(item.value); entry.chosen.push(`copied ${item.type}`); note(`share request #${id}: you copied the ${item.type}`); copy.textContent = 'Copied'; } catch (error) { note(`share request #${id}: the browser refused the clipboard (${error.message}); the ${item.type} was not copied`); copy.textContent = 'Not copied'; } });
        row.append(copy);
        if (item.type === 'url') {
          const ok = /^https?:\/\//i.test(item.value), open = document.createElement('button'); open.textContent = ok ? 'Open in a new tab' : 'Cannot open (not http or https)'; open.disabled = !ok;
          open.addEventListener('click', () => { window.open(item.value, '_blank', 'noopener,noreferrer'); entry.chosen.push('opened link'); note(`share request #${id}: you opened the link in a new tab`); });
          row.append(open);
        }
        bar.append(row);
      }
      const end = document.createElement('div'), ok = document.createElement('button'), no = document.createElement('button'); ok.textContent = 'Done'; no.textContent = 'Dismiss';
      ok.addEventListener('click', () => done(entry.chosen.length > 0)); no.addEventListener('click', () => done(false)); end.append(ok, no); end.style.cssText = 'display:flex;gap:8px'; bar.append(end);
      parent.append(bar);
    },
    clear() { for (const b of document.querySelectorAll('.share-request')) b.remove(); },
    reset() { log.length = 0; this.clear(); },
    summaryLines() { return log.length ? [`share requests (UIActivityViewController, shown on the page; no browser share sheet, nothing sent without a click): ${log.length}`, ...log.map((e) => `  #${e.id}: ${e.items.join('; ')}${e.excluded.length ? ` [excluded: ${e.excluded.join(', ')}]` : ''} -> ${e.result}`)] : []; },
  };
}
