// Section-view e2e.
//
// Baseline (SECTION_ON unset): place a 20x20x20 box, assert 0 clipping planes;
// screenshot from this run = section-off.png.
//
// SECTION_ON=1: full verification in ONE page session:
//   1. Place a 20x20x20 box; measure its real world bbox from the mesh
//      (no placement-convention assumptions).
//   2. Enable a Z section at mid-height; assert renderer.clippingPlanes 0 -> 1
//      and the state round-trips.
//   3. Geometric pixel check (no vision model): project 5 world points through
//      the real camera to screen space, gl.readPixels a 3x3 median at each,
//      with the section ON and again with it OFF (box deselected first so
//      gizmo/selection outline cannot contaminate the samples):
//        - top-face points (center + two offset points, chosen so their
//          post-removal view rays clear the box footprint) MUST change
//          color when the section is enabled  (the top half is gone)
//        - lower-side points MUST NOT change   (the kept half is intact)
//      Two-sided proof: a whole-box clip (S samples change) or a no-op clip
//      (T/N/F samples unchanged) both fail.
//   4. Section is re-enabled at the end so the final screenshot shows the cut.
import { placeAndSelectBox } from './fillet-steps.mjs';

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}

const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

export default async (page) => {
  await page.waitForTimeout(1000);
  await placeAndSelectBox(page, [20, 20, 20]);
  await page.waitForTimeout(300);

  const nPlanes = () => page.evaluate(() => window.__bf.viewportScene.renderer.clippingPlanes.length);

  if (process.env.SECTION_ON !== '1') {
    assert((await nPlanes()) === 0, 'expected 0 clipping planes with section off');
    console.log('section OFF baseline: clippingPlanes=0');
    await page.waitForTimeout(300);
    return;
  }

  // 1. Real world bbox of the box mesh.
  const bbox = await page.evaluate(() => {
    const vs = window.__bf.viewportScene;
    vs.scene.updateMatrixWorld(true);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    vs.objectsRoot.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      const pos = o.geometry.attributes.position;
      const M = o.matrixWorld.elements;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const w = [
          M[0] * x + M[4] * y + M[8] * z + M[12],
          M[1] * x + M[5] * y + M[9] * z + M[13],
          M[2] * x + M[6] * y + M[10] * z + M[14],
        ];
        for (let k = 0; k < 3; k++) {
          if (w[k] < min[k]) min[k] = w[k];
          if (w[k] > max[k]) max[k] = w[k];
        }
      }
    });
    return { min, max };
  });
  const size = bbox.max.map((v, i) => v - bbox.min[i]);
  assert(size.every((s) => Math.abs(s - 20) < 0.5), `box mesh bbox is not ~20^3: ${JSON.stringify(bbox)}`);
  const midZ = (bbox.min[2] + bbox.max[2]) / 2;
  console.log(`box world bbox: ${JSON.stringify(bbox)} -> section offset z=${midZ}`);

  // 2. Enable the section; store assertions.
  assert((await nPlanes()) === 0, 'expected 0 clipping planes before enable');
  await page.evaluate((z) => {
    window.__bf.section.enable();
    window.__bf.section.setAxis('z');
    window.__bf.section.setOffset(z);
  }, midZ);
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    n: window.__bf.viewportScene.renderer.clippingPlanes.length,
    state: window.__bf.section.state(),
  }));
  assert(after.n === 1, `expected 1 clipping plane after enable, got ${after.n}`);
  assert(
    after.state.enabled === true && after.state.axis === 'z' && after.state.flip === false &&
      Math.abs(after.state.offset - midZ) < 1e-9,
    `unexpected section state: ${JSON.stringify(after.state)}`,
  );

  // 3. Sample points from the real bbox. Must-change points are on the top
  //    face but NOT at corners: after the top half is removed, their view ray
  //    must clear the box footprint and hit background. Ray-through-corner
  //    samples instead hit the interior far wall (same orange, ~no delta) or
  //    sit on the silhouette edge — both uninformative (learned 2026-12-16).
  //    S1/S2 are on the kept lower half's camera-facing sides and must not move.
  const [x0, y0, z0] = bbox.min;
  const [x1, y1, z1] = bbox.max;
  const pts = [
    ['T', (x0 + x1) / 2, (y0 + y1) / 2, z1],
    ['A', x0 + (x1 - x0) * 0.75, (y0 + y1) / 2, z1],
    ['B', (x0 + x1) / 2, y0 + (y1 - y0) * 0.75, z1],
    ['S1', x0, (y0 + y1) / 2, z0 + (z1 - z0) * 0.25],
    ['S2', (x0 + x1) / 2, y0, z0 + (z1 - z0) * 0.25],
  ];
  const names = pts.map((p) => p[0]);
  const world = pts.map(([, x, y, z]) => [x, y, z]);

  // Deselect so gizmo/selection outline cannot contaminate pixel samples.
  await page.evaluate(() => window.__bf.getState().select([]));
  await page.waitForTimeout(300);

  // Force a fresh frame, then read back 3x3 median colors at the projected points.
  const projectAndRead = () =>
    page.evaluate((world) => {
      const vs = window.__bf.viewportScene;
      const cam = vs.camera;
      cam.updateMatrixWorld();
      const P = cam.projectionMatrix.elements;
      const V = cam.matrixWorldInverse.elements;
      const gl = vs.renderer.getContext();
      const canvas = vs.renderer.domElement;
      vs.renderer.render(vs.scene, cam);
      const W = canvas.width;
      const H = canvas.height;
      return world.map(([x, y, z]) => {
        const vx = V[0] * x + V[4] * y + V[8] * z + V[12];
        const vy = V[1] * x + V[5] * y + V[9] * z + V[13];
        const vz = V[2] * x + V[6] * y + V[10] * z + V[14];
        const vw = V[3] * x + V[7] * y + V[11] * z + V[15];
        const cx = P[0] * vx + P[4] * vy + P[8] * vz + P[12] * vw;
        const cy = P[1] * vx + P[5] * vy + P[9] * vz + P[13] * vw;
        const cw = P[3] * vx + P[7] * vy + P[11] * vz + P[15] * vw;
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        const rx = Math.round((ndcX * 0.5 + 0.5) * W);
        const ry = Math.round((ndcY * 0.5 + 0.5) * H);
        const px = Math.max(0, Math.min(W - 3, rx - 1));
        const py = Math.max(0, Math.min(H - 3, ry - 1));
        const buf = new Uint8Array(36);
        gl.readPixels(px, py, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        const med = [];
        for (let c = 0; c < 3; c++) {
          const vals = [];
          for (let i = 0; i < 9; i++) vals.push(buf[i * 4 + c]);
          vals.sort((a, b) => a - b);
          med.push(vals[4]);
        }
        return { ndc: [ndcX, ndcY], color: med };
      });
    }, world);

  const onSamples = await projectAndRead();
  onSamples.forEach((s, i) =>
    assert(
      Math.abs(s.ndc[0]) <= 1 && Math.abs(s.ndc[1]) <= 1,
      `sample ${names[i]} projects off-screen: ${JSON.stringify(s.ndc)}`,
    ),
  );

  await page.evaluate(() => window.__bf.section.disable());
  await page.waitForTimeout(300);
  const offSamples = await projectAndRead();

  // Re-enable so the final screenshot (section-on.png) shows the cut.
  await page.evaluate(() => window.__bf.section.enable());
  await page.waitForTimeout(300);

  const deltas = names.map((n, i) => [n, dist(onSamples[i].color, offSamples[i].color)]);
  const byName = Object.fromEntries(deltas);
  console.log('pixel deltas ON vs OFF:', JSON.stringify(byName));
  for (const n of ['T', 'A', 'B']) {
    assert(
      byName[n] > 50,
      `top-half sample ${n} did NOT change with section on (delta ${byName[n].toFixed(1)}) — top half still rendered?`,
    );
  }
  for (const n of ['S1', 'S2']) {
    assert(
      byName[n] < 20,
      `kept-half sample ${n} changed with section on (delta ${byName[n].toFixed(1)}) — kept half altered?`,
    );
  }
  console.log(
    `section ON VERIFIED: top-half pixels removed, kept-half pixels stable; clippingPlanes=1, state=${JSON.stringify(after.state)}`,
  );
  await page.waitForTimeout(200);
};