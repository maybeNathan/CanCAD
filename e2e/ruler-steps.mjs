// E2E verification for the Ruler tool (Tinkercad "R").
//  1. Add a 20 mm box (world bbox X∈[-10,10], Y∈[-10,10], Z∈[0,20]).
//  2. Activate the ruler tool, place the origin at world (0,0,0) via click.
//  3. Select the box → assert X/Y distance labels appear (X ≈ 10, Y ≈ 10).
//  4. Click the X label, edit it to 30, press Enter → assert the box moved so
//     its world-bbox min X ≈ 30 (relative to the ruler origin at 0).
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

  // ── Activate the ruler tool ────────────────────────────────────────
  await page.getByRole('button', { name: 'Ruler tool (R)' }).click();
  await page.waitForTimeout(200);
  const rulerState = await page.evaluate(() => window.__bf.debugRuler());
  log.push(`ruler active=${rulerState.active} origin=${JSON.stringify(rulerState.origin)}`);
  if (!rulerState.active) throw new Error('ruler tool did not activate');

  // ── Place the ruler origin at world (0,0,0) ────────────────────────
  await page.evaluate(() => window.__bf.debugPlaceRuler(0, 0, 0));
  await page.waitForTimeout(200);
  const placed = await page.evaluate(() => window.__bf.debugRuler());
  log.push(`ruler placed at ${JSON.stringify(placed.origin)}`);
  if (!placed.origin) throw new Error('ruler origin was not placed');
  if (!near(placed.origin[0], 0, 0.01) || !near(placed.origin[1], 0, 0.01)) {
    throw new Error(`ruler origin ${JSON.stringify(placed.origin)}, expected [0,0,0]`);
  }

  // ── Select the box ─────────────────────────────────────────────────
  await page.evaluate((id) => window.__bf.getState().select([id]), boxId);
  await page.waitForTimeout(300);
  const selCount = await page.evaluate(() => window.__bf.getState().selection.length);
  if (selCount !== 1) throw new Error(`expected 1 selected, got ${selCount}`);

  // ── Assert X/Y labels are present ──────────────────────────────────
  const labelTexts = await page.evaluate(() => {
    // Ruler labels are absolutely-positioned divs with text like "X 10".
    return [...document.querySelectorAll('div')]
      .filter((d) => /^([XYWDH]) / .test(d.textContent || '') && d.style.position === 'absolute')
      .map((d) => d.textContent.trim());
  });
  log.push(`ruler labels: ${JSON.stringify(labelTexts)}`);
  const xLabel = labelTexts.find((t) => t.startsWith('X '));
  const yLabel = labelTexts.find((t) => t.startsWith('Y '));
  if (!xLabel) throw new Error(`X dimension label not found. labels=${JSON.stringify(labelTexts)}`);
  if (!yLabel) throw new Error(`Y dimension label not found. labels=${JSON.stringify(labelTexts)}`);

  // The box is centered at origin (pos=[0,0,0], 20×20 footprint), so nearest
  // edges are at X=±10, Y=±10 → distances ≈ 10.
  const xVal = parseFloat(xLabel.replace('X ', ''));
  const yVal = parseFloat(yLabel.replace('Y ', ''));
  log.push(`X distance=${xVal} Y distance=${yVal}`);
  if (!near(Math.abs(xVal), 10, 0.5)) throw new Error(`X distance ${xVal}, expected ≈10`);
  if (!near(Math.abs(yVal), 10, 0.5)) throw new Error(`Y distance ${yVal}, expected ≈10`);

  // ── Edit the X distance to 30 ──────────────────────────────────────
  const boxPosBefore = await page.evaluate((id) => [...window.__bf.getState().doc.nodes[id].transform.position], boxId);
  log.push(`box pos before edit: ${JSON.stringify(boxPosBefore)}`);

  await page.evaluate(() => {
    const labels = [...document.querySelectorAll('div')].filter(
      (d) => /^X /.test(d.textContent || '') && d.style.position === 'absolute',
    );
    if (!labels.length) throw new Error('X label element not found in DOM');
    labels[0].click(); // opens the inline input
  });
  await page.waitForTimeout(150);

  const input = page.locator('input[type="number"][step="0.01"]').filter({ visible: true }).first();
  await input.waitFor({ state: 'visible', timeout: 2000 });
  await input.fill('30');
  await input.press('Enter');
  await page.waitForTimeout(300);

  // ── Assert the box moved: world-bbox min X ≈ 30 ────────────────────
  const boxAfter = await page.evaluate((id) => {
    const node = window.__bf.getState().doc.nodes[id];
    const pos = node.transform.position;
    const size = node.size;
    // Box is centered at pos in X/Y; footprint is size[0] × size[1].
    return { min: [pos[0] - size[0] / 2, pos[1] - size[1] / 2, pos[2]], max: [pos[0] + size[0] / 2, pos[1] + size[1] / 2, pos[2] + size[2]] };
  }, boxId);
  log.push(`box bbox after edit: min=[${boxAfter.min}] max=[${boxAfter.max}]`);
  // The ruler measures (signed) to the box's min X edge.
  const edgeX = boxAfter.min[0];
  if (!near(edgeX, 30, 0.5)) throw new Error(`measured box edge X=${edgeX} after editing X distance to 30, expected ≈30`);

  // The ruler origin is at 0, so the distance should now read ≈ 30.
  const labelsAfter = await page.evaluate(() =>
    [...document.querySelectorAll('div')]
      .filter((d) => /^X /.test(d.textContent || '') && d.style.position === 'absolute')
      .map((d) => d.textContent.trim()),
  );
  log.push(`X label after edit: ${JSON.stringify(labelsAfter)}`);
  if (labelsAfter.length) {
    const newX = parseFloat(labelsAfter[0].replace('X ', ''));
    if (!near(newX, 30, 0.5)) throw new Error(`X label ${newX} after edit, expected ≈30`);
  }

  console.log(log.join('\n'));
};
