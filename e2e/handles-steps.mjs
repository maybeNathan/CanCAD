// E2E steps: add a box, select it, drag a bottom corner handle ~80 px and
// assert W/D changed and the opposite world corner stayed fixed (±0.01 mm);
// then drag the height handle up and assert H increased. Takes a mid-drag
// screenshot (held mouse) so the live dimension labels are visible.
const EPS = 0.01;

function cornerWorlds(size, pos) {
  // Bottom-face corners in world space (local frame: origin = center, z = pos.z).
  const hw = size[0] / 2, hd = size[1] / 2, z = pos[2];
  return {
    fixed: [pos[0] - hw, pos[1] - hd, z], // c00: the opposite corner for c11
    moved: [pos[0] + hw, pos[1] + hd, z], // c11
  };
}

export default async (page) => {
  // Add a box via the quick-add toolbar (placeNewShape → snapped workplane hit).
  await page.getByRole('button', { name: 'Box', exact: true }).click();
  await page.waitForTimeout(500);

  // Select it directly in the store (robust against camera/mesh picking).
  await page.evaluate(() => {
    const s = window.__bf.getState();
    s.select([s.doc.rootOrder[0]]);
  });
  await page.waitForTimeout(400);

  const initial = await page.evaluate(() => {
    const s = window.__bf.getState();
    const n = s.doc.nodes[s.selection[0]];
    return {
      id: s.selection[0],
      size: [...n.size],
      position: [...n.transform.position],
      rotation: [...n.transform.rotation],
    };
  });
  if (!initial.id) throw new Error('no selection after addShape');

  // Handle screen positions (canvas-relative).
  const handles = await page.evaluate(() => window.__bf.debugHandles());
  if (!handles || handles.length === 0) throw new Error(`debugHandles returned nothing: ${JSON.stringify(handles)}`);
  const canvasBox = await page.locator('canvas').boundingBox();
  const toPage = (h) => ({ x: canvasBox.x + h.x, y: canvasBox.y + h.y });

  // ---------- 1. Corner drag (c11 = +x,+y bottom corner) ----------
  const c11 = handles.find((h) => h.kind === 'c11');
  if (!c11) throw new Error('c11 handle not found');
  const start = toPage(c11);
  const c00Before = cornerWorlds(initial.size, initial.position).fixed;

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.move(start.x + 80, start.y + 40, { steps: 12 });
  await page.waitForTimeout(400);

  // Mid-drag: live labels should be visible.
  const labelVisible = await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('div')).filter(
      (d) => d.style.position === 'absolute' && d.textContent && d.textContent.match(/^(W|D|H) \d/),
    );
    return labels.filter((l) => l.style.display !== 'none').map((l) => l.textContent);
  });
  await page.screenshot({ path: 'shots/handles-middrag.png' });

  await page.mouse.move(start.x + 85, start.y + 42, { steps: 3 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(400);

  const nodeId = initial.id;
  const afterCorner = await page.evaluate((id) => {
    const s = window.__bf.getState();
    const n = s.doc.nodes[id];
    return { size: [...n.size], position: [...n.transform.position] };
  }, nodeId);
  const c00After = cornerWorlds(afterCorner.size, afterCorner.position).fixed;

  // Size must have changed.
  const sizeChanged =
    Math.abs(afterCorner.size[0] - initial.size[0]) > 0.5 ||
    Math.abs(afterCorner.size[1] - initial.size[1]) > 0.5;
  if (!sizeChanged) throw new Error(`corner drag did not change size: ${initial.size} -> ${afterCorner.size}`);

  // Opposite corner (c00) must stay fixed within 0.01 mm.
  for (let i = 0; i < 3; i++) {
    if (Math.abs(c00After[i] - c00Before[i]) > EPS) {
      throw new Error(`opposite corner moved: axis ${i} ${c00Before[i]} -> ${c00After[i]}`);
    }
  }

  // ---------- 2. Height handle drag (h) ----------
  const handles2 = await page.evaluate(() => window.__bf.debugHandles());
  const hh = handles2.find((h) => h.kind === 'h');
  if (!hh) throw new Error('h handle not found');
  const hStart = toPage(hh);
  const hBefore = afterCorner.size[2];
  const posBefore = [...afterCorner.position];

  await page.mouse.move(hStart.x, hStart.y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.move(hStart.x, hStart.y - 60, { steps: 10 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.waitForTimeout(400);

  const afterHeight = await page.evaluate((id) => {
    const s = window.__bf.getState();
    const n = s.doc.nodes[id];
    return { size: [...n.size], position: [...n.transform.position] };
  }, nodeId);

  if (!(afterHeight.size[2] > hBefore + 0.5)) {
    throw new Error(`height drag did not increase H: ${hBefore} -> ${afterHeight.size[2]}`);
  }
  // Base must stay put (x, y, z of the origin unchanged by height drag).
  for (let i = 0; i < 3; i++) {
    if (Math.abs(afterHeight.position[i] - posBefore[i]) > EPS) {
      throw new Error(`height drag moved the base: axis ${i} ${posBefore[i]} -> ${afterHeight.position[i]}`);
    }
  }

  console.log(`corner drag OK: size ${JSON.stringify(initial.size)} -> ${JSON.stringify(afterCorner.size)}, opposite corner fixed`);
  console.log(`height drag OK: H ${hBefore} -> ${afterHeight.size[2]}, base fixed at ${JSON.stringify(afterHeight.position)}`);
  console.log(`mid-drag labels: ${JSON.stringify(labelVisible)}`);
};
