// Render every public example into shots/example-<id>.png (uses window.__bf). Run via scripts/shot.mjs STEPS.
export default async (page) => {
  const idx = await page.evaluate(() => fetch('/examples/index.json').then(r => r.json()));
  for (const ex of idx) {
    await page.evaluate(async (file) => {
      const doc = await fetch('/examples/' + file.replace(/^.*\//, '')).then(r => r.json());
      window.__bf.getState().loadDoc(doc);
      window.__bf.getState().clearSelection();
    }, ex.file);
    await page.waitForTimeout(1200);
    await page.keyboard.press('f').catch(() => {});
    await page.waitForTimeout(600);
    await page.screenshot({ path: `shots/example-${ex.id}.png` });
    console.log('rendered', ex.id);
  }
};
