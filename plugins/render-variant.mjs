// Offscreen/temporary device & environment variant capture (`lab.renderVariant`).
export async function renderVariant({
  engine,
  getDevice,
  getEnvironment,
  waitNextFrame,
  captureImage,
  variant = {},
  timeoutMs = 3000,
}) {
  if (!engine) throw Object.assign(new Error('No app is running.'), { code: 'no-app' });
  const prevDev = structuredClone(getDevice());
  const prevEnv = structuredClone(getEnvironment());
  const nextDev = {
    ...prevDev,
    ...(variant.widthPt ? { widthPt: Number(variant.widthPt) } : {}),
    ...(variant.heightPt ? { heightPt: Number(variant.heightPt) } : {}),
    ...(variant.scale ? { scale: Number(variant.scale) } : {}),
    ...(variant.appearance ? { appearance: String(variant.appearance) } : {}),
    ...(variant.safeArea ? { safeArea: { ...prevDev.safeArea, ...variant.safeArea } } : {}),
    ...(variant.orientation ? { orientation: String(variant.orientation) } : {}),
  };
  const nextEnv = {
    ...prevEnv,
    ...(variant.appearance ? { appearance: String(variant.appearance) } : {}),
    ...(variant.dynamicType ? { dynamicType: String(variant.dynamicType) } : {}),
    ...(variant.locale ? { locale: String(variant.locale) } : {}),
    ...(variant.region ? { region: String(variant.region) } : {}),
    ...(variant.reduceMotion !== undefined ? { reduceMotion: !!variant.reduceMotion } : {}),
  };

  try {
    engine.setDevice(nextDev);
    engine.setEnvironment(nextEnv);
    const frame = await waitNextFrame(Math.max(200, Math.min(10000, Number(timeoutMs) || 3000)));
    const shot = await captureImage(variant);
    return { ...shot, width: nextDev.widthPt, height: nextDev.heightPt, frame };
  } finally {
    try {
      engine.setDevice(prevDev);
      engine.setEnvironment(prevEnv);
    } catch { /* ignore */ }
  }
}
