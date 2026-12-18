export const DEFAULT_RELAY_ORIGIN = 'http://127.0.0.1:8787';

// Finding the relay by itself: the page asks GET <relay>/hello on load, when it is shown again and every few seconds while no relay is connected, and connects as soon as one
// answers. A browser may ask the user before a public page reaches this computer (Chrome's Local Network Access permission, "loopback-network" / "local-network-access", as in
// the Android lab): while it would ask, nothing is probed without the user's gesture ("Connect relay"), so a visitor who never uses a relay is never asked; once the user has
// allowed it, the page finds the relay by itself from then on. A page served from this computer needs no permission.
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const LNA_NAMES = ['loopback-network', 'local-network-access'];

/** 'granted' | 'prompt' | 'denied' | 'unsupported' (the browser has no such permission: it never asks). */
export async function localNetworkAccess({ permissions = globalThis.navigator?.permissions, location = globalThis.location } = {}) {
  try { if (LOOPBACK_HOSTS.has(String(location?.hostname ?? ''))) return 'granted'; } catch { /* no location: ask the browser */ }
  if (typeof permissions?.query !== 'function') return 'unsupported';
  for (const name of LNA_NAMES) {
    try { const status = await permissions.query({ name }); if (['granted', 'prompt', 'denied'].includes(status?.state)) return status.state; } catch { /* an unknown name in this browser */ }
  }
  return 'unsupported';
}

/** Calls onChange(state) whenever the browser's Local Network Access permission changes (the user allowed or blocked it). */
export async function watchLocalNetworkAccess(onChange, { permissions = globalThis.navigator?.permissions } = {}) {
  if (typeof permissions?.query !== 'function') return;
  for (const name of LNA_NAMES) {
    try { const status = await permissions.query({ name }); status.addEventListener?.('change', () => onChange(status.state)); return; } catch { /* an unknown name in this browser */ }
  }
}

export function loopbackOrigin(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) return null;
    return url.origin;
  } catch { return null; }
}

export async function probeLocalRelayInfo(origin, { timeoutMs = 2000 } = {}) {
  const response = await fetch(`${origin}/hello`, {
    signal: AbortSignal.timeout(timeoutMs), cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const info = await response.json();
  if (info?.relay !== 'apk-lab-relay') throw new Error('Unexpected response from local relay.');
  return {
    version: typeof info.version === 'string' ? info.version.slice(0, 32) : '',
    features: Array.isArray(info.features) ? info.features.map(String) : [],
    platforms: Array.isArray(info.platforms) ? info.platforms.map(String) : [],
    simctl: info.simctl && typeof info.simctl === 'object' ? info.simctl : null,
  };
}

export async function probeLocalRelay(origin, options) {
  return (await probeLocalRelayInfo(origin, options)).version;
}

export function localRelayUrl(origin, target, extra = null) {
  if (!origin || loopbackOrigin(origin) !== origin) return null;
  if (!target || !['http:', 'https:'].includes(target.protocol)) return null;
  const url = new URL(origin);
  if (target.origin === url.origin) return null;
  url.searchParams.set('url', target.href);
  if (extra && typeof extra === 'object') {
    for (const [name, value] of Object.entries(extra)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value));
    }
  }
  return url;
}
