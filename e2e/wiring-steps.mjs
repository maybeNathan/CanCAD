// E2E wiring verification:
//   (a) import an SVG via the hidden file input → assert a 'mesh' node exists
//   (b) group two boxes, select the group, drag its +X/+Y corner handle
//       → assert the combined world bbox grew and the opposite corner stayed
//         fixed (±0.5 mm)
//   (c) open the Designs dashboard → after autosave (~6 s) assert the current
//       design card shows a thumbnail <img> with a data: URL, then close it.
import fs from 'node:fs';

// ── (a) SVG import ────────────────────────────────────────────────────────
const svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
  <path fill-rule="evenodd" d="M0 0 H40 V40 H0 Z M10 10 H30 V30 H10 Z"/>
</svg>`;
const svgPath = '/tmp/wiring-test.svg';
fs.writeFileSync(svgPath, svgText);

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}

export default async (page) => {
  // Give the kernel/viewport a moment to finish mounting.
  await page.waitForTimeout(600);

  // ── (a) Import SVG ────────────────────────────────────────────────────
  const fileInput = page.locator('input[type="file"][accept=".stl,.obj,.svg"]');
  assert(await fileInput.count() === 1, 'hidden import input not found');
  await fileInput.setInputFiles(svgPath);
  await page.waitForTimeout(800);

  const meshNode = await page.evaluate(() => {
    const s = window.__bf.getState();
    return Object.values(s.doc.nodes).find((n) => n.kind === 'mesh');
  });
  assert(meshNode, 'SVG import did not create a mesh node');
  console.log(`SVG import OK: mesh node "${meshNode.name}"`);

  // ── (b) Group two boxes + corner-handle resize ────────────────────────
  // Add two boxes via the toolbar quick-add, then group them.
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Box', exact: true }).click();
    await page.waitForTimeout(i === 0 ? 400 : 500);
  }
  const boxIds = await page.evaluate(() => {
    const s = window.__bf.getState();
    const ids = s.doc.rootOrder.filter((id) => s.doc.nodes[id]?.kind === 'box');
    return ids.slice(-2);
  });
  assert(boxIds.length === 2, `expected 2 boxes, got ${boxIds.length}`);

  // Select both, then group via the store action (Ctrl+G equivalent).
  await page.evaluate((ids) => { const s = window.__bf.getState(); s.select(ids); s.group(); }, boxIds);
  await page.waitForTimeout(500);

  // The group is now the single root node (mesh + 2 boxes were root; group
  // replaced the two boxes in rootOrder).
  const groupInfo = await page.evaluate(() => {
    const s = window.__bf.getState();
    const g = Object.values(s.doc.nodes).find((n) => n.type === 'group');
    if (!g) return null;
    s.select([g.id]);
    return { id: g.id, children: g.children.length };
  });
  assert(groupInfo, 'group was not created');
  console.log(`Group OK: "${groupInfo.id}" with ${groupInfo.children} children`);
  await page.waitForTimeout(400); // let handles layout

  // Read the combined world bbox (same evaluation the handles use).
  const boxBefore = await page.evaluate(() => window.__bf.groupBox());
  assert(boxBefore, 'groupBox() returned null for the selected group');
  const w0 = boxBefore.max[0] - boxBefore.min[0];
  const d0 = boxBefore.max[1] - boxBefore.min[1];

  // Opposite corner for the +X/+Y handle (gc11) is the min/min corner.
  const opposite = [boxBefore.min[0], boxBefore.min[1], boxBefore.min[2]];

  // Handle screen positions.
  const handles = await page.evaluate(() => window.__bf.debugHandles());
  assert(handles && handles.length > 0, `debugHandles empty: ${JSON.stringify(handles)}`);
  const gc11 = handles.find((h) => h.kind === 'gc11');
  const gc00 = handles.find((h) => h.kind === 'gc00');
  assert(gc11 && gc00, 'gc11/gc00 corner handles not found');
  const canvasBox = await page.locator('canvas').nth(1).boundingBox();
  const toPage = (h) => ({ x: canvasBox.x + h.x, y: canvasBox.y + h.y });
  const start = toPage(gc11);
  const anchor = toPage(gc00); // opposite corner (the pivot)

  // Drag gc11 AWAY from gc00 in screen space (guarantees growth regardless of
  // camera orientation): normalize the gc00→gc11 screen vector and extend it.
  let vx = start.x - anchor.x;
  let vy = start.y - anchor.y;
  const len = Math.hypot(vx, vy) || 1;
  vx = (vx / len) * 70;
  vy = (vy / len) * 70;

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.move(start.x + vx, start.y + vy, { steps: 10 });
  await page.waitForTimeout(300);

  // Mid-drag: live dimension labels should be visible.
  const liveLabel = await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('div')).filter(
      (d) => d.style.position === 'absolute' && /W \d/.test(d.textContent || ''),
    );
    return labels.filter((l) => l.style.display !== 'none').map((l) => l.textContent);
  });
  await page.screenshot({ path: 'shots/wiring-group-resize.png' });

  await page.mouse.up();
  await page.waitForTimeout(400);

  const boxAfter = await page.evaluate(() => window.__bf.groupBox());
  assert(boxAfter, 'groupBox() returned null after drag');
  const w1 = boxAfter.max[0] - boxAfter.min[0];
  const d1 = boxAfter.max[1] - boxAfter.min[1];
  assert(w1 > w0 + 0.5 && d1 > d0 + 0.5, `bbox did not grow: W ${w0}→${w1}, D ${d0}→${d1}`);

  // Opposite (min/min) corner must stay fixed within ±0.5 mm.
  for (let i = 0; i < 3; i++) {
    assert(Math.abs(boxAfter.min[i] - opposite[i]) <= 0.5,
      `opposite corner moved on axis ${i}: ${opposite[i]} → ${boxAfter.min[i]}`);
  }
  console.log(`Group resize OK: W ${w0.toFixed(1)}→${w1.toFixed(1)}, D ${d0.toFixed(1)}→${d1.toFixed(1)}, opposite corner fixed`);
  console.log(`mid-drag live labels: ${JSON.stringify(liveLabel)}`);

  // ── (c) Dashboard thumbnail ───────────────────────────────────────────
  await page.evaluate(() => window.__bf.openDashboard());
  await page.waitForTimeout(300);
  const dlg = await page.locator('.bf-dashboard').count();
  assert(dlg === 1, 'dashboard did not open');
  await page.screenshot({ path: 'shots/wiring-dashboard.png' });

  // Autosave fires ~800 ms after edits; thumbnail is throttled to 5 s and
  // captured on the next save. Wait ~6 s for one to land. Then reopen the
  // dashboard (it reads thumbnails on mount) to pick up the saved image.
  await page.waitForTimeout(6000);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__bf.openDashboard()); // remount → refresh list
  await page.waitForTimeout(400);

  const thumb = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll('.bf-design-card-thumb img'));
    return imgs.map((img) => img.getAttribute('src')).filter((src) => src && src.startsWith('data:'));
  });
  const cardCount = await page.locator('.bf-design-card').count();
  assert(thumb.length > 0, `no data-URL thumbnail found (${cardCount} cards)`);
  console.log(`Dashboard OK: ${thumb.length} design card(s) with thumbnail`);

  await page.getByRole('button', { name: 'Close' }).click();
  await page.waitForTimeout(200);
  assert((await page.locator('.bf-dashboard').count()) === 0, 'dashboard did not close');
  console.log('Dashboard closed OK');
};
