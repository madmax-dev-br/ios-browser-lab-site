// Side-panel / workspace tab manager for page extensions (`lab.tab.open`).
export const SIDE_TAB_LIMITS = Object.freeze({ perOwner: 4, total: 12, htmlBytes: 512 * 1024 });

function buildTabSrcdoc(html, tabId) {
  const bridge = `<script>
    window.labTabId = ${JSON.stringify(tabId)};
    window.lab = window.lab || {};
    window.lab.postMessage = (data) => parent.postMessage({ source: 'ios-lab-tab', tabId: window.labTabId, data }, '*');
    window.addEventListener('message', (e) => {
      if (e.data && e.data.source === 'ios-lab-tab-host' && e.data.tabId === window.labTabId) {
        window.dispatchEvent(new CustomEvent('lab-message', { detail: e.data.data }));
        if (typeof window.onLabMessage === 'function') window.onLabMessage(e.data.data);
      }
    });
  <\/script>`;
  const content = String(html ?? '');
  if (/<head[\s>]/i.test(content)) return content.replace(/<head([\s>])/i, `<head$1${bridge}`);
  return `<!doctype html><html><head><meta charset="utf-8">${bridge}</head><body>${content}</body></html>`;
}

export class SideTabManager {
  #tabs = new Map();
  #nextId = 1;
  #container = null;
  #tabBar = null;
  #hostPane = null;
  #onMessage = null;
  #onClosed = null;

  constructor({ onMessage = null, onClosed = null } = {}) {
    this.#onMessage = onMessage;
    this.#onClosed = onClosed;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('message', (ev) => {
        if (ev.data?.source !== 'ios-lab-tab') return;
        const tab = this.#tabs.get(ev.data.tabId);
        if (!tab) return;
        this.#onMessage?.({ owner: tab.owner, id: tab.id, data: ev.data.data });
      });
    }
  }

  mount({ tabBar, hostPane }) {
    this.#tabBar = tabBar ?? null;
    this.#hostPane = hostPane ?? null;
    this.#render();
  }

  open({ owner, title = 'Extension', html = '', icon = '', focus = true }) {
    const htmlStr = String(html ?? '');
    if (htmlStr.length > SIDE_TAB_LIMITS.htmlBytes) {
      throw Object.assign(new Error('Tab HTML exceeds 512 KiB limit.'), { code: 'limit' });
    }
    if (this.#tabs.size >= SIDE_TAB_LIMITS.total) {
      throw Object.assign(new Error(`Extension tab limit (${SIDE_TAB_LIMITS.total}) reached.`), { code: 'limit' });
    }
    let ownerCount = 0;
    for (const t of this.#tabs.values()) if (t.owner === owner) ownerCount++;
    if (ownerCount >= SIDE_TAB_LIMITS.perOwner) {
      throw Object.assign(new Error(`Extension may open at most ${SIDE_TAB_LIMITS.perOwner} tabs.`), { code: 'limit' });
    }

    const id = `tab_${this.#nextId++}`;
    const entry = {
      id,
      owner,
      title: String(title || 'Extension').slice(0, 60),
      icon: String(icon || ''),
      html: htmlStr,
      active: !!focus,
      iframe: null,
    };
    this.#tabs.set(id, entry);
    this.#render(focus ? id : null);
    return { id, title: entry.title };
  }

  postMessage({ owner, id, data }) {
    const entry = this.#tabs.get(String(id ?? ''));
    if (!entry) throw Object.assign(new Error(`Unknown tab id: ${id}`), { code: 'not-found' });
    if (owner !== undefined && entry.owner !== owner) {
      throw Object.assign(new Error('Tab belongs to another extension.'), { code: 'forbidden' });
    }
    entry.iframe?.contentWindow?.postMessage({ source: 'ios-lab-tab-host', tabId: entry.id, data }, '*');
    return { ok: true };
  }

  setTitle({ owner, id, title }) {
    const entry = this.#tabs.get(String(id ?? ''));
    if (!entry) throw Object.assign(new Error(`Unknown tab id: ${id}`), { code: 'not-found' });
    if (owner !== undefined && entry.owner !== owner) {
      throw Object.assign(new Error('Tab belongs to another extension.'), { code: 'forbidden' });
    }
    entry.title = String(title || 'Extension').slice(0, 60);
    this.#render();
    return { id: entry.id, title: entry.title };
  }

  close({ owner, id }) {
    const entry = this.#tabs.get(String(id ?? ''));
    if (!entry) return { closed: false };
    if (owner !== undefined && entry.owner !== owner) {
      throw Object.assign(new Error('Tab belongs to another extension.'), { code: 'forbidden' });
    }
    this.#tabs.delete(entry.id);
    this.#render();
    this.#onClosed?.({ owner: entry.owner, id: entry.id });
    return { closed: true, id: entry.id };
  }

  clearOwner(owner) {
    let closed = 0;
    for (const [id, t] of this.#tabs.entries()) {
      if (t.owner !== owner) continue;
      this.#tabs.delete(id);
      closed++;
      this.#onClosed?.({ owner, id });
    }
    if (closed) this.#render();
    return closed;
  }

  list(owner = null) {
    const out = [];
    for (const t of this.#tabs.values()) {
      if (owner && t.owner !== owner) continue;
      out.push({ id: t.id, owner: t.owner, title: t.title });
    }
    return out;
  }

  #render(focusId = null) {
    if (!this.#tabBar || !this.#hostPane) return;
    this.#tabBar.querySelectorAll('[data-lab-ext-tab]').forEach((n) => n.remove());
    this.#hostPane.querySelectorAll('[data-lab-ext-tab-body]').forEach((n) => n.remove());
    for (const entry of this.#tabs.values()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tab-btn ext-side-tab';
      btn.dataset.labExtTab = entry.id;
      btn.textContent = entry.title;
      const closeSpan = document.createElement('span');
      closeSpan.className = 'ext-tab-close';
      closeSpan.textContent = ' ×';
      closeSpan.addEventListener('click', (e) => {
        e.stopPropagation();
        this.close({ id: entry.id });
      });
      btn.appendChild(closeSpan);

      const pane = document.createElement('div');
      pane.className = 'ext-side-tab-pane';
      pane.dataset.labExtTabBody = entry.id;
      pane.hidden = true;
      const iframe = document.createElement('iframe');
      iframe.sandbox = 'allow-scripts allow-forms';
      iframe.srcdoc = buildTabSrcdoc(entry.html, entry.id);
      iframe.style.cssText = 'width:100%;height:100%;border:0;background:transparent;';
      entry.iframe = iframe;
      pane.appendChild(iframe);

      btn.addEventListener('click', () => {
        this.#activate(entry.id);
      });

      this.#tabBar.appendChild(btn);
      this.#hostPane.appendChild(pane);
    }
    if (focusId && this.#tabs.has(focusId)) this.#activate(focusId);
  }

  #activate(id) {
    if (!this.#tabBar || !this.#hostPane) return;
    for (const b of this.#tabBar.children) {
      b.classList?.toggle('active', b.dataset?.labExtTab === id);
    }
    for (const p of this.#hostPane.children) {
      if (p.dataset?.labExtTabBody) p.hidden = p.dataset.labExtTabBody !== id;
      else if (p.dataset?.panel) p.hidden = true;
    }
  }
}
