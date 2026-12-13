// High-level scroll inspection & scripted scrolling for page extensions and MCP (`scrollInfo`, `scrollTo`, `scrollToPercent`).
export async function readScrollInfo(engine, opts = {}) {
  const res = await engine.pluginQuery('scrollState', { handle: opts.handle, all: opts.all === true });
  return res?.value ?? null;
}

export async function scrollToTarget(engine, {
  handle = null,
  x = null,
  y = null,
  dx = null,
  dy = null,
  percentX = null,
  percentY = null,
  steps = 8,
  point = null,
} = {}) {
  const info = await readScrollInfo(engine, { handle, all: false });
  if (!info) throw Object.assign(new Error('No active scroll container found on screen.'), { code: 'not-found' });

  let deltaX = 0;
  let deltaY = 0;
  if (dx !== null || dy !== null) {
    deltaX = Number(dx) || 0;
    deltaY = Number(dy) || 0;
  } else if (percentX !== null || percentY !== null) {
    const px = percentX !== null ? Math.max(0, Math.min(100, Number(percentX))) / 100 : null;
    const py = percentY !== null ? Math.max(0, Math.min(100, Number(percentY))) / 100 : null;
    if (px !== null) deltaX = px * info.maxX - info.x;
    if (py !== null) deltaY = py * info.maxY - info.y;
  } else {
    if (x !== null) deltaX = Number(x) - info.x;
    if (y !== null) deltaY = Number(y) - info.y;
  }

  const anchorX = Number(point?.x) || Math.round((info.viewport?.width || 402) / 2);
  const anchorY = Number(point?.y) || Math.round((info.viewport?.height || 874) / 2);
  const n = Math.max(1, Math.min(24, Number(steps) || 8));
  const stepX = deltaX / n;
  const stepY = deltaY / n;
  if (Math.abs(deltaX) >= 0.5 || Math.abs(deltaY) >= 0.5) {
    for (let i = 0; i < n; i++) {
      engine.wheel(anchorX, anchorY, stepX, stepY, performance.now());
      await new Promise((r) => setTimeout(r, 16));
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  const after = await readScrollInfo(engine, { handle: info.handle, all: false });
  return after ?? info;
}
