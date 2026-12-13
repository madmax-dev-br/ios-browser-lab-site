// The browser device's simctl commands. Arguments are parsed locally and never passed to a shell.
const usage = [
  'xcrun simctl list devices [booted] [-j]',
  'xcrun simctl listapps booted',
  'xcrun simctl install booted <app.ipa|app.app|app.zip>',
  'xcrun simctl launch booted <bundle-id>',
  'xcrun simctl terminate booted <bundle-id>',
  'xcrun simctl uninstall booted <bundle-id>',
  "xcrun simctl openurl booted 'labprobe://item/42?tab=details'",
  'xcrun simctl io booted screenshot [screen.png]',
  'xcrun simctl ui booted appearance [light|dark]',
  'xcrun simctl spawn booted log show',
].join('\n');

function words(line) {
  const args = [];
  let word = '', quote = '', started = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === quote) { quote = ''; continue; }
    if (c === '\\' && quote !== "'") {
      if (++i >= line.length) throw new Error('trailing escape');
      word += line[i]; started = true; continue;
    }
    if (quote || !/\s/.test(c)) {
      if (!quote && (c === '"' || c === "'")) quote = c;
      else word += c;
      started = true;
    } else if (started) { args.push(word); word = ''; started = false; }
  }
  if (quote) throw new Error('unclosed quote');
  if (started) args.push(word);
  return args;
}

export async function runSimctl(line, device) {
  const error = (message, code = 1) => ({ code, stderr: `simctl: ${message}` });
  let args;
  try { args = words(line); } catch (e) { return error(e.message, 64); }
  return runSimctlArgs(args, device);
}

export async function runSimctlArgs(rawArgs, device) {
  const ok = (stdout = '') => ({ code: 0, stdout });
  const error = (message, code = 1) => ({ code, stderr: `simctl: ${message}` });
  const args = Array.isArray(rawArgs) ? rawArgs.map(String) : [];
  if (args[0] === 'xcrun' && args[1] === 'simctl') args.splice(0, 2);
  else if (args[0] === 'simctl') args.shift();
  const [command, target, ...rest] = args;
  if (!command || ['help', '-h', '--help'].includes(command)) return ok(usage);
  if (command === 'list') {
    const flags = args.slice(1).filter((arg) => arg !== '-j' && arg !== '--json');
    if (['', 'devices', 'devices booted'].includes(flags.join(' '))) {
      const { name, runtime, udid } = device.identity;
      const entry = { name, ...(udid ? { udid } : {}), state: 'Booted', isAvailable: true };
      return ok(args.includes('-j') || args.includes('--json')
        ? JSON.stringify({ devices: { [runtime]: [entry] } }, null, 2)
        : `== Devices ==\n-- ${runtime} --\n    ${name}${udid ? ` (${udid})` : ''} (Booted)`);
    }
    return error('supported list query: list devices [booted] [-j]', 64);
  }
  if (!['listapps', 'install', 'launch', 'terminate', 'uninstall', 'openurl', 'io', 'ui', 'spawn'].includes(command)) {
    return error(`${command} is unavailable in iOS Browser Lab. See simctl help.`, 127);
  }
  const { name: deviceName, udid: deviceUdid } = device.identity ?? {};
  const targetMatches = target === 'booted'
    || (deviceUdid && String(target).toLowerCase() === String(deviceUdid).toLowerCase())
    || (deviceName && target === deviceName);
  if (!targetMatches) return error(`${command} requires the browser device selector booted`, 64);
  const [value, option] = rest;
  if (['install', 'launch', 'terminate', 'uninstall', 'openurl'].includes(command) && (rest.length !== 1 || !value)) {
    return error(`expected one argument after ${command} booted`, 64);
  }
  try {
    switch (command) {
      case 'listapps': {
        if (rest.length) return error('usage: simctl listapps booted', 64);
        const apps = await device.apps();
        return ok(JSON.stringify(Object.fromEntries(apps.map((app) => [app.bundleId, {
          CFBundleIdentifier: app.bundleId, CFBundleDisplayName: app.name, CFBundleVersion: app.build,
        }])), null, 2));
      }
      case 'install': return ok(await device.install(value));
      case 'launch': return ok(await device.launch(value));
      case 'terminate': return ok(await device.terminate(value));
      case 'uninstall': return ok(await device.uninstall(value));
      case 'openurl': return ok(await device.openURL(value));
      case 'io':
        if (value === 'screenshot' && rest.length <= 2) {
          const file = (option || 'screen.png').split(/[\\/]/).pop();
          if (!file || file === '-') return error('screenshot requires a download filename', 64);
          return { ...ok(`Downloaded ${file}`), download: { file, blob: await device.screenshot() } };
        }
        return error('usage: simctl io booted screenshot [screen.png]', 64);
      case 'ui':
        if (value === 'appearance' && rest.length <= 2 && (option === undefined || ['light', 'dark'].includes(option))) {
          return ok(await device.appearance(option));
        }
        return error('usage: simctl ui booted appearance [light|dark]', 64);
      case 'spawn':
        if (rest.join(' ') === 'log show') return ok(device.logs());
        return error('spawn supports only the app console snapshot: simctl spawn booted log show', 127);
    }
  } catch (e) { return error(e.message); }
}
