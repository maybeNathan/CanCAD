// 18 — Rulers on canvas edges + Canvas size popover.
//  (a) Canvas popover: click "256 × 256" → doc.settings.workplaneSize = [256,256].
//  (b) Add a 20 mm box at the origin → X/Y distance labels = 118 (256/2 − 10).
//  (c) Click the X distance label, type 50, Enter → box world bbox min X ≈ −78.
//  (d) Click empty canvas → selection cleared (rulers don't block picking);
//      click the box → selected again.
//  (e) R hides the rulers (active=false, labels hidden); R again shows them.
export default async (page) => {
  await page.waitForFunction(() => window.__bf?.viewportScene && window.__bf.getState)
  const expect = (c, m) => { if (!c) throw new Error(m) }
  const near = (a, b, eps) => Math.abs(a - b) < eps
  const num = (t) => (t == null ? NaN : parseFloat(String(t).replace(/^[A-Z]\s*/, '')))

  // ── (a) Canvas popover → 256 × 256 ────────────────────────────────
  await page.getByRole('button', { name: 'Canvas size' }).click()
  const popover = page.locator('[data-bf="canvas-size"]')
  expect(await popover.isVisible(), 'canvas popover should open')
  // Really on screen (Playwright's isVisible ignores clipping — the toolbar used to clip every dropdown):
  const onTop = await page.evaluate(() => {
    const el = document.querySelector('[data-bf="canvas-size"]'), r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height - 12)
    return !!hit && el.contains(hit)
  })
  expect(onTop, 'canvas popover is clipped / hidden behind other UI')
  await page.getByText('256 × 256 (Bambu X1/P1)').click()
  await page.waitForTimeout(300)
  const size = await page.evaluate(() => window.__bf.getState().doc.settings.workplaneSize)
  console.log(`workplaneSize after preset: [${size}]`)
  expect(size[0] === 256 && size[1] === 256, `expected [256,256], got [${size}]`)

  // ── (b) Add Box → distance labels = 118 ───────────────────────────
  await page.getByText('Box', { exact: true }).first().click()
  await page.waitForTimeout(800)
  const boxId = await page.evaluate(() => window.__bf.getState().doc.rootOrder[0])
  const dbg = await page.evaluate(() => window.__bf.debugRuler())
  console.log(`debugRuler: active=${dbg.active} origin=${JSON.stringify(dbg.origin)} labels=${JSON.stringify(dbg.labels)}`)
  expect(dbg.active === true, 'rulers should be visible')
  expect(near(dbg.origin[0], -128, 0.01) && near(dbg.origin[1], -128, 0.01), `origin should be [-128,-128,0]`)
  expect(near(num(dbg.labels.x), 118, 0.01), `labels.x should be '118', got ${JSON.stringify(dbg.labels.x)}`)
  expect(near(num(dbg.labels.y), 118, 0.01), `labels.y should be '118', got ${JSON.stringify(dbg.labels.y)}`)

  // ── (c) Edit X distance to 50 → bbox min X ≈ −78 ──────────────────
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('div')].find(
      (d) => d.textContent === 'X 118' && d.style.position === 'absolute' && d.style.display !== 'none',
    )
    if (!el) throw new Error('X distance label not found')
    el.click()
  })
  await page.waitForTimeout(150)
  const input = page.locator('input[type="number"][step="0.01"]').filter({ visible: true }).first()
  await input.waitFor({ state: 'visible', timeout: 2000 })
  await input.fill('50')
  await input.press('Enter')
  await page.waitForTimeout(400)
  const bb = await page.evaluate((id) => {
    const b = window.__bf.worldBBox(id)
    return { min: b.min, max: b.max }
  }, boxId)
  console.log(`box bbox after X=50: min=[${bb.min}] max=[${bb.max}]`)
  expect(near(bb.min[0], -78, 0.01), `bbox min X ≈ −78, got ${bb.min[0]}`)
  const labelsAfter = await page.evaluate(() => window.__bf.debugRuler().labels.x)
  expect(near(num(labelsAfter), 50, 0.01), `X label should be '50', got ${JSON.stringify(labelsAfter)}`)

  // ── (d) Rulers don't block selection ──────────────────────────────
  const r = await page.evaluate(() => { const rr = window.__bf.viewportScene.controls.domElement.getBoundingClientRect(); return { x: rr.left, y: rr.top, w: rr.width, h: rr.height } })
  // Click empty canvas (far back-left, well outside the small centered box).
  await page.mouse.click(r.x + 60, r.y + 40)
  await page.waitForTimeout(250)
  let sel = await page.evaluate(() => window.__bf.getState().selection.length)
  console.log(`selection after empty click: ${sel}`)
  expect(sel === 0, `empty click should clear selection, got ${sel}`)

  // Click the box where it is now (it was moved to X = 50 from the edge): project its bbox centre.
  const bp = await page.evaluate((id) => {
    const s = window.__bf.viewportScene, b = window.__bf.worldBBox(id)
    const v = s.camera.position.clone().set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2).project(s.camera)
    const rr = s.controls.domElement.getBoundingClientRect()
    return [rr.left + ((v.x + 1) / 2) * rr.width, rr.top + ((1 - v.y) / 2) * rr.height]
  }, boxId)
  await page.mouse.click(bp[0], bp[1])
  await page.waitForTimeout(250)
  sel = await page.evaluate(() => window.__bf.getState().selection.length)
  console.log(`selection after box click: ${sel}`)
  expect(sel === 1, `clicking the box should select it, got ${sel}`)

  // ── (e) R toggles visibility ──────────────────────────────────────
  await page.keyboard.press('r')
  await page.waitForTimeout(250)
  let st = await page.evaluate(() => window.__bf.debugRuler())
  console.log(`after R: active=${st.active} labels=${JSON.stringify(st.labels)}`)
  expect(st.active === false, 'R should hide rulers')
  expect(st.labels.x === null && st.labels.y === null, 'labels should be hidden')

  await page.keyboard.press('r')
  await page.waitForTimeout(250)
  st = await page.evaluate(() => window.__bf.debugRuler())
  console.log(`after R again: active=${st.active} labels.x=${st.labels.x}`)
  expect(st.active === true, 'R should show rulers again')
  expect(near(num(st.labels.x), 50, 0.01), `X label should be back to '50', got ${JSON.stringify(st.labels.x)}`)

  console.log('PASS: canvas presets, edge rulers, editable distances, selection, R toggle')
}
