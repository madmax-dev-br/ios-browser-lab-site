// The colours of an app's launch screen (UILaunchScreen › UIColorName in its Assets.car), for the page's splash: { light, dark } where each is { bg, fg, from } or null.
import { parsePlist } from './plist.mjs?b=71b5727c8bcae85b7984bd674448121a227709e5';
import { createCarAssets } from '../engines/binary/runtime/host/assets-car.mjs?b=71b5727c8bcae85b7984bd674448121a227709e5';
export async function launchStyles(bundle) {
  const plist = parsePlist(await bundle.read('Info.plist')), name = plist?.UILaunchScreen?.UIColorName;
  if (typeof name !== 'string' || !bundle.has('Assets.car')) return null;
  const car = createCarAssets(await bundle.read('Assets.car')), style = (dark) => {
    const c = car.color(name, dark); if (!c) return null; const [r, g, b, a = 1] = c, lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return { bg: `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`, fg: lum > 0.55 ? '#1c1c1e' : '#f2f2f7', from: `UILaunchScreen UIColorName ${name}` };
  };
  return { light: style(false), dark: style(true) };
}
