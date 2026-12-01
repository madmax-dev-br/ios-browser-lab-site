export function createTerminal(root, run) {
  const form = root.querySelector('form'), input = form.querySelector('input');
  const screen = root.querySelector('.simctl-screen'), output = root.querySelector('pre');
  const picker = root.querySelector('input[type=file]');
  const history = [];
  let index = 0, draft = '';
  const print = (line) => {
    output.textContent = (output.textContent + line + '\n').slice(-120000);
    screen.scrollTop = screen.scrollHeight;
  };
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
    if (!line || input.disabled) return;
    input.value = '';
    if (history.at(-1) !== line) history.push(line);
    if (history.length > 60) history.shift();
    index = history.length; draft = '';
    if (line === 'clear') { output.textContent = ''; return; }
    print(`$ ${line}`);
    input.disabled = true;
    try {
      const result = await run(line, choose);
      if (result.download) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(result.download.blob);
        link.download = result.download.file;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      if (result.stdout) print(result.stdout);
      if (result.stderr) print(result.stderr);
      if (result.code) print(`status ${result.code}`);
    } catch (e) { print(e.message); }
    finally { input.disabled = false; if (root.open) input.focus(); }
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (index === history.length) draft = input.value;
    index = Math.max(0, Math.min(history.length, index + (event.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[index] ?? draft;
  });
  root.addEventListener('toggle', () => { if (root.open) input.focus(); });
}
