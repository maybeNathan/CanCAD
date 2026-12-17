// E2E geometry-snap verification (night shift 2026-12-15, cycle 7/8):
//   Two boxes: A at [0,0,10], B at [60.7,0.6,10] (off-grid corner positions).
//   Drag A by its center; release with the cursor over B's TOP corner
//   [50.7,-9.4,20] (screen-projected). Geometry snap (12 px capture radius)
//   must put A's grabbed point (its center) on that corner, i.e. A's final
//   XY within 4 mm of [50.7,-9.4] — while grid snap alone would leave A ~19 mm
//   away (the corner's z=20 projects to a different plane-z=10 world point).
//   Then screenshot: the two boxes should visibly overlap at the corner.
function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}

export default async (page) => {
  await page.waitForTimeout(600);

  // Two boxes via the toolbar quick-add (proven pattern from wiring-steps).
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Box', exact: true }).click();
    await page.waitForTimeout(i === 0 ? 400 : 500);
  }
  const [aId, bId] = await page.evaluate(() => {
    const s = window.__bf.getState();
    const ids = s.doc.rootOrder.filter((id) => s.doc.nodes[id]?.kind === 'box');
    return ids.slice(-2);
  });
  assert(aId && bId, 'expected 2 boxes');

  // Deterministic placement (deliberately off-grid so grid snap != snap target).
  await page.evaluate(
    ([a, b]) => {
      window.__bf.getState().updateNodes({
        [a]: { transform: { position: [0, 0, 10] } },
        [b]: { transform: { position: [60.7, 0.6, 10] } },
      });
    },
    [aId, bId],
  );
  await page.waitForTimeout(600); // let the viewport sync

  const settings = await page.evaluate(() => window.__bf.getState().doc.settings);
  assert(settings.snapEnabled === true, 'snapEnabled must be true for this test');

  // Screen pixels for world points, via the live camera.
  const px = async (w) =>
    page.evaluate((p) => {
      const scene = window.__bf.viewportScene;
      const canvas = scene.canvas;
      const rect = canvas.getBoundingClientRect();
      const v = scene.camera.position.clone();
      v.set(p[0], p[1], p[2]);
      v.project(scene.camera);
      return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
    }, w);

  const aCenter = await px([0, 0, 10]);
  const corner = await px([50.7, -9.4, 20]); // B's top corner nearest the origin

  // Drag A: press its center, exceed the 4 px threshold, release over the corner.
  await page.mouse.move(aCenter.x, aCenter.y);
  await page.mouse.down();
  await page.mouse.move(aCenter.x + 5, aCenter.y + 5, { steps: 2 });
  await page.waitForTimeout(100);
  await page.mouse.move(corner.x, corner.y, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(400);

  const posA = await page.evaluate((id) => window.__bf.getState().doc.nodes[id].transform.position, aId);
  console.log('A final position:', JSON.stringify(posA));
  assert(Math.abs(posA[0] - 50.7) < 4, `A.x ${posA[0]} not within 4mm of corner 50.7 (snap did not fire?)`);
  assert(Math.abs(posA[1] - -9.4) < 4, `A.y ${posA[1]} not within 4mm of corner -9.4`);
  assert(Math.abs(posA[2] - 10) < 1e-6, `A.z changed: ${posA[2]} (move is XY-only)`);
  console.log('SNAP E2E OK: grabbed point landed on B corner (within 4mm)');
};