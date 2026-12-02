export const DEFAULT_RELAY_ORIGIN = 'http://127.0.0.1:8787';

export function loopbackOrigin(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) return null;
    return url.origin;
  } catch { return null; }
}

export async function probeLocalRelay(origin) {
  const response = await fetch(`${origin}/hello`, {
    signal: AbortSignal.timeout(2000), cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const info = await response.json();
  if (info?.relay !== 'apk-lab-relay') throw new Error('Unexpected response from local relay.');
  return typeof info.version === 'string' ? info.version.slice(0, 32) : '';
}

export function localRelayUrl(origin, target) {
  if (!origin || loopbackOrigin(origin) !== origin) return null;
  if (!target || !['http:', 'https:'].includes(target.protocol)) return null;
  const url = new URL(origin);
  if (target.origin === url.origin) return null;
  url.searchParams.set('url', target.href);
  return url;
}
