// E2E steps for the viewport: add Box + Cylinder, select the box mesh, and
// assert the store reflects both nodes and the selection.
export default async (page) => {
  // Add shapes via the quick-add toolbar buttons.
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Cylinder', exact: true }).click();
  await page.waitForTimeout(400);

  // Assert both nodes exist in the store.
  const doc = await page.evaluate(() => window.__bf.getState().doc);
  if (doc.rootOrder.length < 2) throw new Error(`Expected >=2 nodes, got ${doc.rootOrder.length}`);

  // Click the box mesh (left of center on the workplane).
  const canvas = page.locator('canvas');
  const bb = await canvas.boundingBox();
  // Box sits near the origin; in the default camera it projects slightly left of
  // center and a bit below mid-height.
  const cx = bb.x + bb.width * 0.49;
  const cy = bb.y + bb.height * 0.52;
  await page.mouse.click(cx, cy);
  await page.waitForTimeout(300);

  // Assert a selection was made.
  const selection = await page.evaluate(() => window.__bf.getState().selection);
  if (selection.length !== 1) throw new Error(`Expected 1 selected, got ${selection.length}`);

  // Screenshot is taken by the harness after this returns.
};
