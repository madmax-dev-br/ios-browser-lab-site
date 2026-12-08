// The phone's home screen with no app running, drawn by the lab: its own wallpaper and the installed apps (installed-apps.mjs), each with its own icon from its
// bundle (ios/app-icon.mjs) or the lab's placeholder (the first letter of its name), and its name. A click launches the app; a long press (or the context menu)
// offers Remove app and, as a separate choice, Remove app and its data. The same apps are listed in Controls › App › Installed apps. Nothing else: no system
// apps, no folders, no dock.
const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const mib = (n) => `${(n / 1048576).toFixed(1)} MiB`;

export function createHomeScreen({ $, onLaunch, onRemove, onForceStop = () => {} }) {
  const board = $('ios-springboard'), list = $('installed-list'), home = $('ios-home');
  let apps = [], urls = [], menuFor = null;
  const iconNode = (app, cls) => {
    const img = (blob, className) => { const n = el('img', className); const url = URL.createObjectURL(blob); urls.push(url); n.src = url; n.alt = ''; return n; };
    // on the board, an icon with its own dark variant carries both: the screen's appearance (data-appearance, device-view.mjs) shows one (ios-lab.css)
    if (app.icon && app.iconDark && cls !== 'list') { const f = document.createDocumentFragment(); f.append(img(app.icon, 'icon-light'), img(app.iconDark, 'icon-dark')); return f; }
    if (app.icon) return img(app.icon);
    return cls === 'list' ? el('span', 'il-ph') : el('span', 'sb-placeholder', (app.name ?? '?').trim().charAt(0).toUpperCase() || '?');
  };
  const closeMenu = () => { board.querySelector('.sb-menu')?.remove(); menuFor = null; };
  function openMenu(button, app) {
    closeMenu(); menuFor = app.bundleId;
    const menu = el('div', 'sb-menu'); menu.setAttribute('role', 'menu');
    const open = el('button', '', 'Open'), rm = el('button', 'danger', 'Remove app'), rmData = el('button', 'danger', 'Remove app and its data');
    for (const b of [open, rm, rmData]) { b.type = 'button'; b.setAttribute('role', 'menuitem'); }
    open.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); onLaunch(app.bundleId); });
    rm.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); onRemove(app.bundleId, false); });
    rmData.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); onRemove(app.bundleId, true); });
    menu.append(open, rm, rmData); button.append(menu); open.focus();
  }
  function render() {
    for (const u of urls) URL.revokeObjectURL(u); urls = [];
    board.replaceChildren(...apps.map((app) => {
      const b = el('button', 'sb-app'); b.type = 'button'; b.dataset.bundleId = app.bundleId; b.setAttribute('role', 'listitem'); b.setAttribute('aria-label', `${app.name}: open (long press for Remove)`);
      const icon = el('span', 'sb-icon'); icon.append(iconNode(app)); b.append(icon, el('span', 'sb-label', app.name));
      let timer = null, long = false;
      b.addEventListener('pointerdown', () => { long = false; timer = setTimeout(() => { long = true; openMenu(b, app); }, 600); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearTimeout(timer));
      b.addEventListener('click', (e) => { if (long || e.target.closest('.sb-menu')) return; closeMenu(); onLaunch(app.bundleId); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(b, app); });
      return b;
    }));
    list.replaceChildren(...apps.map((app) => {
      const li = el('li'); li.dataset.bundleId = app.bundleId;
      const text = el('span', 'il-text', app.name); text.append(el('small', '', `${app.bundleId}${app.version ? ` · ${app.version}` : ''} · ${mib(app.size)} · installed ${app.installedAt.slice(0, 10)}`));
      const launch = el('button', 'cp-button', 'Launch'), stop = el('button', 'cp-button', 'Force stop'), rm = el('button', 'cp-button', 'Remove'), rmData = el('button', 'cp-button', 'Remove with data');
      for (const b of [launch, stop, rm, rmData]) b.type = 'button'; stop.addEventListener('click', () => onForceStop(app.bundleId));
      launch.addEventListener('click', () => onLaunch(app.bundleId)); rm.addEventListener('click', () => onRemove(app.bundleId, false)); rmData.addEventListener('click', () => onRemove(app.bundleId, true));
      li.append(iconNode(app, 'list'), text, launch, stop, rm, rmData); return li;
    }));
    $('installed-summary').textContent = apps.length ? `${apps.length} app${apps.length === 1 ? '' : 's'}` : 'none';
    if (!apps.length) list.replaceChildren(el('li', 'il-empty', 'No app installed yet: open an .ipa or an .app above.'));
    sync();
  }
  /** The board shows when there are apps (also behind the error screen); the one line stays as the empty state. */
  function sync() { const show = apps.length > 0;   // the error screen is over the preview, not on the phone: the home screen behind it shows the app's icon, as the Android lab's launcher does
    board.hidden = !show; home.classList.toggle('has-apps', show); $('ios-home-text').hidden = show; }
  document.addEventListener('click', (e) => { if (menuFor && !e.target.closest('.sb-menu') && e.target.closest('.sb-app')?.dataset.bundleId !== menuFor) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  return { set(next) { apps = next; render(); }, sync, get apps() { return apps; } };
}
