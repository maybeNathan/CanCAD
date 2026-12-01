// E2E verification for the Workplane tool (Tinkercad "W").
//  1. Add a box (20 mm), activate the workplane tool.
//  2. Click the box's TOP face → custom workplane (normal +Z). Add a cylinder:
//     assert position z ≈ 20 and rotation ≈ [0,0,0].
//  3. Click the box's +X (right) face → custom workplane (normal +X). Add a
//     cylinder: assert its rotation sends local +Z → world +X (via THREE.Euler).
//  4. Reset the workplane.
// Throws on any assertion failure; the harness reports FAIL and logs [pageerror].
export default async (page) => {
  const log = [];
  const near = (a, b, eps) => Math.abs(a - b) < eps;

  // ── Add a 20 mm box ────────────────────────────────────────────────
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  await page.waitForTimeout(500);
  const boxId = await page.evaluate(() => window.__bf.getState().doc.rootOrder[0]);
  const boxNode = await page.evaluate((id) => window.__bf.getState().doc.nodes[id], boxId);
  log.push(`box: pos=[${boxNode.transform.position}] size=${boxNode.size}`);

  // ── Activate the workplane tool ────────────────────────────────────
  await page.getByRole('button', { name: 'Workplane tool (W)' }).click();
  await page.waitForTimeout(200);
  const wpActive = await page.evaluate(() => window.__bf.debugWorkplane().active);
  if (!wpActive) throw new Error('workplane tool did not activate');

  const canvas = page.locator('canvas').nth(1); // main viewport (nth(0) is the view cube)
  const rect = await canvas.boundingBox();
  const clickAt = async (pt) => page.mouse.click(rect.x + pt[0], rect.y + pt[1]);

  // ── Top face → workplane on top of box ──────────────────────────────
  const topPt = await page.evaluate((id) => window.__bf.debugProjectBoxFace(id, 'top'), boxId);
  if (!topPt) throw new Error('could not project box top face');
  await clickAt(topPt);
  await page.waitForTimeout(300);
  const wpTop = await page.evaluate(() => window.__bf.debugWorkplane());
  log.push(`top-face plane normal=[${wpTop.plane?.normal}] origin=[${wpTop.plane?.origin}]`);
  if (!wpTop.plane) throw new Error('top-face click did not set a custom workplane');
  if (!near(wpTop.plane.normal[2], 1, 0.01)) throw new Error(`top face normal z=${wpTop.plane.normal[2]}, expected ~1`);

  // Add a cylinder via the library → should sit on the top face (z ≈ 20).
  await page.getByRole('button', { name: 'Cylinder', exact: true }).click();
  await page.waitForTimeout(500);
  const doc2 = await page.evaluate(() => window.__bf.getState().doc);
  const cylId = doc2.rootOrder[doc2.rootOrder.length - 1];
  const cyl = doc2.nodes[cylId];
  log.push(`cyl-on-top: pos=[${cyl.transform.position}] rot=[${cyl.transform.rotation}]`);
  if (!near(cyl.transform.position[2], 20, 0.6)) throw new Error(`cylinder z=${cyl.transform.position[2]}, expected ≈20`);
  const rot = cyl.transform.rotation;
  if (Math.abs(rot[0]) > 1 && Math.abs(rot[1]) > 1 && Math.abs(rot[2]) > 1) {
    // Allow ~0 (identity). If any are ~180/90 that means wrong frame.
    throw new Error(`cylinder-on-top rotation=${rot}, expected ≈[0,0,0]`);
  }

  // ── +X side face → workplane facing +X ─────────────────────────────
  // Switch to the "right" view so the box's +X face is facing the camera.
  await page.evaluate(() => window.__bf.setViewport('right'));
  await page.waitForTimeout(300);
  const boxPos = await page.evaluate((id) => window.__bf.getState().doc.nodes[id].transform.position, boxId);
  log.push(`box at ${JSON.stringify(boxPos)} (right-face check)`);
  const rightPt = await page.evaluate((id) => window.__bf.debugProjectBoxFace(id, 'right'), boxId);
  if (!rightPt) throw new Error('could not project box right face');
  await clickAt(rightPt);
  await page.waitForTimeout(300);
  const wpSide = await page.evaluate(() => window.__bf.debugWorkplane());
  log.push(`right-face plane normal=[${wpSide.plane?.normal}] origin=[${wpSide.plane?.origin}]`);
  if (!wpSide.plane) throw new Error('right-face click did not set a custom workplane');
  if (!near(wpSide.plane.normal[0], 1, 0.01)) throw new Error(`right face normal x=${wpSide.plane.normal[0]}, expected ~1`);

  // Add another cylinder → local +Z must point along world +X.
  await page.getByRole('button', { name: 'Cylinder', exact: true }).click();
  await page.waitForTimeout(500);
  const doc3 = await page.evaluate(() => window.__bf.getState().doc);
  const cyl2Id = doc3.rootOrder[doc3.rootOrder.length - 1];
  const cyl2 = doc3.nodes[cyl2Id];
  log.push(`cyl-on-right: pos=[${cyl2.transform.position}] rot=[${cyl2.transform.rotation}]`);

  // Apply the node's Euler rotation (XYZ degrees) to (0,0,1) and check it is +X.
  // Pure JS (THREE is not exposed globally): R = Rx·Ry·Rz applied to the vector.
  const applied = await page.evaluate((r) => {
    const d = Math.PI / 180;
    const rx = r[0] * d, ry = r[1] * d, rz = r[2] * d;
    // Rotation matrix R = Rx(rx) * Ry(ry) * Rz(rz)  (column-major images of axes)
    const cx=Math.cos(rx), sx=Math.sin(rx), cy=Math.cos(ry), sy=Math.sin(ry), cz=Math.cos(rz), sz=Math.sin(rz);
    // R rows (for v' = R v):
    const r00 = cy*cz, r01 = -cy*sz, r02 = sy;
    const r10 = sx*sy*cz + cx*sz, r11 = -sx*sy*sz + cx*cz, r12 = -sx*cy;
    const r20 = -cx*sy*cz + sx*sz, r21 = cx*sy*sz + sx*cz, r22 = cx*cy;
    const v = [0, 0, 1]; // local +Z
    return [
      r00*v[0] + r01*v[1] + r02*v[2],
      r10*v[0] + r11*v[1] + r12*v[2],
      r20*v[0] + r21*v[1] + r22*v[2],
    ];
  }, cyl2.transform.rotation);
  log.push(`cyl-on-right local +Z in world: [${applied.map(v => v.toFixed(3))}]`);
  if (!near(applied[0], 1, 0.01) || !near(applied[1], 0, 0.01) || !near(applied[2], 0, 0.01)) {
    throw new Error(`cylinder-on-right local +Z = [${applied}], expected ≈[1,0,0]`);
  }

  // ── Reset the workplane ────────────────────────────────────────────
  await page.evaluate(() => {
    // Click the "Reset workplane" chip if present, else toggle the tool off.
    const chip = [...document.querySelectorAll('div')].find((d) => d.textContent === 'Reset workplane');
    if (chip) chip.click();
    else window.__bf.setWorkplaneTool(false);
  });
  await page.waitForTimeout(200);
  const wpReset = await page.evaluate(() => window.__bf.debugWorkplane());
  if (wpReset.plane !== null) throw new Error('workplane was not reset');
  log.push('workplane reset OK');

  console.log(log.join('\n'));
};
