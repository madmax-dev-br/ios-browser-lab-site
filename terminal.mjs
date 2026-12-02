export function createTerminal(root, run) {
  const form = root.querySelector('form'), input = form.querySelector('input');
  const screen = root.querySelector('.simctl-screen'), output = root.querySelector('pre');
  const picker = root.querySelector('input[type=file]');
  const history = [];
  let index = 0, draft = '', busy = false;
  const MAX_LINES = 600;
  const trim = () => { while (output.childNodes.length > MAX_LINES) output.firstChild.remove(); };
  const scrollBottom = () => { screen.scrollTop = screen.scrollHeight; };
  const appendLine = (text, cls = '') => {
    const line = document.createElement('div');
    line.className = cls ? `adb-line ${cls}` : 'adb-line';
    line.textContent = text;
    output.append(line);
    trim();
    scrollBottom();
  };
  const appendBlock = (text, cls = '') => {
    for (const line of String(text).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')) appendLine(line, cls);
  };
  const appendHints = () => {
    appendLine('simctl help · ↑ ↓ history · Ctrl+L clear', 'adb-hint');
    appendLine("Try: xcrun simctl openurl booted 'labprobe://item/42'", 'adb-hint');
  };
  const setBusy = (on) => {
    busy = on;
    input.disabled = on;
    form.dataset.busy = String(on);
    screen.dataset.busy = String(on);
    scrollBottom();
  };
  appendHints();
  screen.addEventListener('click', (event) => {
    if (event.target.closest('button, a')) return;
    if (window.getSelection?.().toString()) return;
    if (!busy) input.focus();
  });
  const choose = (path) => new Promise((resolve, reject) => {
    const folder = /\.app\/?$/i.test(path);
    picker.webkitdirectory = folder;
    picker.accept = folder ? '' : '.ipa,.zip';
    const button = root.querySelector('.simctl-pick');
    button.hidden = false;
    button.textContent = `Choose ${folder ? 'app folder' : 'app archive'}…`;
    const finish = (files) => {
      picker.onchange = picker.oncancel = button.onclick = null;
      picker.value = '';
      button.hidden = true;
      if (!files.length) { reject(new Error('file selection cancelled')); return; }
      resolve(folder ? files.map((file) => ({ path: file.webkitRelativePath, file })) : files[0]);
    };
    picker.oncancel = () => finish([]);
    picker.onchange = () => finish(Array.from(picker.files));
    button.onclick = () => picker.click();
    picker.click();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const line = input.value.trim();
    if (!line || busy) return;
    input.value = '';
    if (history.at(-1) !== line) history.push(line);
    if (history.length > 60) history.shift();
    index = history.length; draft = '';
    if (line === 'clear') { output.textContent = ''; return; }
    appendLine(line, 'adb-command');
    setBusy(true);
    try {
      const result = await run(line, choose);
      if (result.download) {
        const url = URL.createObjectURL(result.download.blob);
        if (result.download.blob?.type?.startsWith('image/')) {
          const img = document.createElement('img');
          img.className = 'adb-image';
          img.alt = result.download.file;
          img.src = url;
          output.append(img);
          trim();
          scrollBottom();
        }
        const link = document.createElement('a');
        link.href = url;
        link.download = result.download.file;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      if (result.stdout) appendBlock(result.stdout);
      if (result.stderr) appendBlock(result.stderr, 'adb-error');
      if (result.code) appendLine(`status ${result.code}`, 'adb-note');
    } catch (e) { appendBlock(e.message ?? String(e), 'adb-error'); }
    finally { setBusy(false); if (root.open) input.focus(); }
  });
  input.addEventListener('keydown', (event) => {
    if (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      output.textContent = '';
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (index === history.length) draft = input.value;
    index = Math.max(0, Math.min(history.length, index + (event.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[index] ?? draft;
  });
  root.addEventListener('toggle', () => { if (root.open) { scrollBottom(); input.focus(); } });
}
