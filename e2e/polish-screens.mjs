// E2E steps for polish screenshots: add a few shapes, select one, then resize
// the viewport to the requested width (polish-width in env) and wait for layout.
export default async (page) => {
  const width = parseInt(process.env.POLISH_WIDTH || '1400', 10)
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(300);

  // Add a few shapes and select one (the cylinder).
  const ids = await page.evaluate(async () => {
    const a = await window.__bf.placeNewShape('box');
    const b = await window.__bf.placeNewShape('cylinder');
    const c = await window.__bf.placeNewShape('box');
    if (b) window.__bf.getState().select([b]);
    return [a, b, c];
  });
  if (!ids[0] || !ids[1] || !ids[2]) throw new Error('placeNewShape failed');
  await page.waitForTimeout(800);
};
