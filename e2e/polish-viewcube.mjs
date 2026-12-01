// E2E: click the TOP face of the view cube (screen position from the debug hook)
// and assert the main camera looks straight down (direction z ≈ −1).
export default async (page) => {
  await page.evaluate(async () => {
    await window.__bf.placeNewShape('box');
  });
  await page.waitForTimeout(600);

  // TOP face center, in main-canvas-relative coords.
  const fc = await page.evaluate(() => window.__bf.debugViewCube().faces.top);
  if (!fc) throw new Error('debugViewCube: TOP face center not available');
  const canvasBB = await page.locator('canvas').first().boundingBox();
  await page.mouse.click(canvasBB.x + fc[0], canvasBB.y + fc[1]);
  await page.waitForTimeout(700); // 200 ms view tween + margin

  // Compute the main camera's view direction (target − position, normalized).
  const check = await page.evaluate(() => {
    const scene = window.__bf.viewportScene;
    const pos = scene.camera.position;
    const tgt = scene.controls.target;
    const dx = tgt.x - pos.x;
    const dy = tgt.y - pos.y;
    const dz = tgt.z - pos.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    return { dx: dx / len, dy: dy / len, dz: dz / len, pos: [pos.x, pos.y, pos.z] };
  });
  console.log('After TOP click — direction:', JSON.stringify(check));
  if (Math.abs(check.dz - -1) > 0.01) throw new Error(`Expected camera looking straight down (dz≈-1), got dz=${check.dz}`);
  if (Math.abs(check.dx) > 0.01 || Math.abs(check.dy) > 0.01) throw new Error(`Expected pure down direction, got dx=${check.dx} dy=${check.dy}`);
};
