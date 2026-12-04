// E2E verification for the rulers (Tinkercad-style, on the canvas edges).
// The old click-to-place ruler mode is gone: rulers are always visible on the
// front / left edges (origin = front-left corner, 0,0 there) and show blue
// dimension lines to the selection automatically.
//  1. Add a 20 mm box at the origin (default 200 mm canvas).
//  2. Select it → assert X/Y distance labels appear (100 mm from each edge).
//  3. Click the X label, edit to 130, Enter → box moves so its world-bbox min X ≈ 30.
//  4. Press R → rulers hidden (active=false, labels gone); R again → visible.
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

  // ── Rulers are visible by default, origin at the front-left corner ──
  const rulerState = await page.evaluate(() => window.__bf.debugRuler());
  log.push(`ruler visible=${rulerState.active} origin=${JSON.stringify(rulerState.origin)}`);
  if (!rulerState.active) throw new Error('rulers should be visible by default');
  const [wpW, wpD] = await page.evaluate(() => window.__bf.getState().doc.settings.workplaneSize);
  if (!near(rulerState.origin[0], -wpW / 2, 0.01) || !near(rulerState.origin[1], -wpD / 2, 0.01)) {
    throw new Error(`ruler origin ${JSON.stringify(rulerState.origin)}, expected [-${wpW / 2},-${wpD / 2},0]`);
  }

  // ── Select the box ─────────────────────────────────────────────────
  await page.evaluate((id) => window.__bf.getState().select([id]), boxId);
  await page.waitForTimeout(300);
  const selCount = await page.evaluate(() => window.__bf.getState().selection.length);
  if (selCount !== 1) throw new Error(`expected 1 selected, got ${selCount}`);

  // ── Assert X/Y distance labels are present (edge → bbox min) ───────
  const labels = await page.evaluate(() => window.__bf.debugRuler().labels);
  log.push(`labels: ${JSON.stringify(labels)}`);
  if (!labels.x || !labels.y) throw new Error(`X/Y distance labels missing: ${JSON.stringify(labels)}`);
  // Box centered at origin (footprint ±10) on a 200 mm canvas → 90 mm from each edge to the nearest face (Tinkercad measures to the bbox edge).
  const xVal = parseFloat(labels.x.replace('X ', ''));
  const yVal = parseFloat(labels.y.replace('Y ', ''));
  log.push(`X distance=${xVal} Y distance=${yVal}`);
  if (!near(xVal, 90, 0.5)) throw new Error(`X distance ${xVal}, expected ≈90`);
  if (!near(yVal, 90, 0.5)) throw new Error(`Y distance ${yVal}, expected ≈90`);

  // ── Edit the X distance to 130 ─────────────────────────────────────
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('div')].find(
      (d) => /^X /.test(d.textContent || '') && d.style.position === 'absolute' && d.style.display !== 'none',
    );
    if (!el) throw new Error('X label element not found in DOM');
    el.click(); // opens the inline input
  });
  await page.waitForTimeout(150);

  const input = page.locator('input[type="number"][step="0.01"]').filter({ visible: true }).first();
  await input.waitFor({ state: 'visible', timeout: 2000 });
  await input.fill('130');
  await input.press('Enter');
  await page.waitForTimeout(300);

  // ── Assert the box moved: world-bbox min X ≈ 30 (130 − 100) ─────────
  const boxAfter = await page.evaluate((id) => {
    const node = window.__bf.getState().doc.nodes[id];
    const pos = node.transform.position;
    const size = node.size;
    return { min: [pos[0] - size[0] / 2, pos[1] - size[1] / 2, pos[2]], max: [pos[0] + size[0] / 2, pos[1] + size[1] / 2, pos[2] + size[2]] };
  }, boxId);
  log.push(`box bbox after edit: min=[${boxAfter.min}] max=[${boxAfter.max}]`);
  if (!near(boxAfter.min[0], 30, 0.5)) throw new Error(`measured box edge X=${boxAfter.min[0]} after editing X distance to 130, expected ≈30`);

  // The X label should now read ≈ 130 (distance from the front-left corner).
  const labelsAfter = await page.evaluate(() => window.__bf.debugRuler().labels.x);
  log.push(`X label after edit: ${labelsAfter}`);
  if (labelsAfter) {
    const newX = parseFloat(labelsAfter.replace('X ', ''));
    if (!near(newX, 130, 0.5)) throw new Error(`X label ${newX} after edit, expected ≈130`);
  }

  // ── R toggles visibility ───────────────────────────────────────────
  await page.keyboard.press('r');
  await page.waitForTimeout(200);
  const hidden = await page.evaluate(() => window.__bf.debugRuler());
  log.push(`after R: visible=${hidden.active}`);
  if (hidden.active) throw new Error('R should hide the rulers');
  if (hidden.labels.x !== null || hidden.labels.y !== null) throw new Error('labels should be hidden');

  await page.keyboard.press('r');
  await page.waitForTimeout(200);
  const shown = await page.evaluate(() => window.__bf.debugRuler());
  log.push(`after R again: visible=${shown.active}`);
  if (!shown.active) throw new Error('R should show the rulers again');

  console.log(log.join('\n'));
};
