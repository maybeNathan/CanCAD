// E2E: import a real STEP file (20mm box fixture) via the drag-drop pipeline,
// then assert the mesh node landed in the doc with the right bbox.
// Usage: STEPS=e2e/step-import-steps.mjs node scripts/shot.mjs shots/step-import.png URL
import { readFileSync } from "node:fs";

export default async (page) => {
  await page.getByRole("button", { name: "Box" }).waitFor({ timeout: 15000 });

  const bytes = readFileSync(new URL("../tests/fixtures/step/box-20.step", import.meta.url));
  const b64 = bytes.toString("base64");

  // Build a File in the page and deliver it through the real window drop handler.
  await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const file = new File([u8], "box-20.step", { type: "application/step" });
    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true }));
  }, b64);

  // The STEP import runs in the OCCT worker; wait for the node to appear.
  await page.waitForFunction(() => {
    const s = window.__bf.getState().doc;
    return Object.values(s.nodes).some((n) => n.type === "shape" && /box-20/.test(n.name || ""));
  }, { timeout: 45_000 });

  // Assert geometry: one mesh node, bbox ~20x20x20 (CanCAD placement).
  const report = await page.evaluate(() => {
    const doc = window.__bf.getState().doc;
    const id = Object.values(doc.nodes).find((n) => /box-20/.test(n.name || "")) &&
      Object.keys(doc.nodes).find((k) => /box-20/.test(doc.nodes[k].name || ""));
    const node = doc.nodes[id];
    const bb = window.__bf.worldBBox(id);
    return { id, kind: node.kind, size: node.size, bb };
  });
  console.log("STEP-IMPORT-E2E " + JSON.stringify(report));

  const dims = report.bb ? [report.bb.max[0]-report.bb.min[0], report.bb.max[1]-report.bb.min[1], report.bb.max[2]-report.bb.min[2]] : null;
  if (!dims || dims.some((d) => Math.abs(d - 20) > 0.5)) {
    throw new Error("STEP import e2e: bbox wrong: " + JSON.stringify(report));
  }
  await page.waitForTimeout(600); // let the viewport settle
};
