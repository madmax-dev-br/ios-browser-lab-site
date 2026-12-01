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
  if (info?.relay !== 'apk-lab-relay' || !Array.isArray(info.platforms) || !info.platforms.includes('ios')) throw new Error('Start APK Lab Relay with iOS or both platforms enabled.');
  return typeof info.version === 'string' ? info.version.slice(0, 32) : '';
}

export function localRelayUrl(origin, target) {
  if (!origin || loopbackOrigin(origin) !== origin || !loopbackOrigin(target)) return null;
  const url = new URL(origin);
  if (url.protocol === target.protocol && url.port === target.port) return null;
  url.searchParams.set('url', target.href);
  return url;
}
