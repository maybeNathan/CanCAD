// E2E: true face-to-face measurement between two selected shapes.
// Adds two 20mm boxes with a 4mm X gap, selects both, and asserts the ruler shows
// a measurement label whose value equals the true surface gap (NOT the bbox guess).
// Usage: STEPS=$PWD/e2e/measure-steps.mjs node scripts/shot.mjs shots/measure.png URL
export default async (page) => {
  await page.getByRole("button", { name: "Box" }).waitFor({ timeout: 15000 });

  const ids = await page.evaluate(() => {
    const s = window.__bf.getState();
    const a = s.addShape({ kind: "box", name: "measA", size: [20, 20, 20], transform: { position: [0, 0, 0] } });
    const b = s.addShape({ kind: "box", name: "measB", size: [20, 20, 20], transform: { position: [24, 0, 0] } });
    s.select([a, b]);
    return [a, b];
  });

  // Wait for the measurement label (the only ruler label carrying "mm").
  await page.waitForFunction(() => {
    const labels = [...document.querySelectorAll("[data-ruler-label]")];
    return labels.some((l) => /mm/.test(l.textContent || "") && l.style.display !== "none");
  }, { timeout: 15000 });

  const report = await page.evaluate((ids) => {
    const bbA = window.__bf.worldBBox(ids[0]);
    const bbB = window.__bf.worldBBox(ids[1]);
    const gap = bbB.min[0] - bbA.max[0];
    const expected = String(Math.round(gap * 100) / 100);
    const texts = [...document.querySelectorAll("[data-ruler-label]")]
      .filter((l) => l.style.display !== "none")
      .map((l) => l.textContent);
    const measure = texts.find((t) => /mm/.test(t || "")) || null;
    return { gap, expected, measure, texts };
  }, ids);
  console.log("MEASURE-E2E " + JSON.stringify(report));

  if (!report.measure || !report.measure.includes(report.expected + " mm")) {
    throw new Error("measure e2e: expected label with '" + report.expected + " mm', got " + JSON.stringify(report));
  }
  if (Math.abs(report.gap - 4) > 0.01) {
    throw new Error("measure e2e: fixture gap wrong: " + report.gap);
  }
  await page.waitForTimeout(600); // let the viewport settle
};