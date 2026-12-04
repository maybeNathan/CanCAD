// 16 — marquee (drag-box) selection: two shapes, drag a box over empty space
// across both → both selected; a small box around one → only it; also in the
// orthographic view; Ctrl+drag must orbit, not marquee.
export default async (page) => {
  await page.waitForFunction(() => window.__bf?.viewportScene && window.__bf.getState)
  await page.getByText('Box', { exact: true }).first().click()
  await page.waitForTimeout(300)
  await page.getByText('Cylinder', { exact: true }).first().click()
  await page.waitForTimeout(1500)

  const sel = () => page.evaluate(() => window.__bf.getState().selection.length)
  const rect = () => page.evaluate(() => {
    const r = window.__bf.viewportScene.controls.domElement.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height }
  })
  // screen position of each node's bbox center, via the live camera
  const centers = () => page.evaluate(() => {
    const s = window.__bf.viewportScene, st = window.__bf.getState()
    const r = s.controls.domElement.getBoundingClientRect()
    return st.doc.rootOrder.map((id) => {
      const bb = window.__bf.worldBBox(id)
      const v = s.camera.position.clone().set((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2).project(s.camera)
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]
    })
  })
  const drag = async (x0, y0, x1, y1, mods = []) => {
    for (const m of mods) await page.keyboard.down(m)
    await page.mouse.move(x0, y0)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12)
    await page.mouse.up()
    for (const m of mods) await page.keyboard.up(m)
    await page.waitForTimeout(300)
  }
  const expect = (cond, msg) => { if (!cond) throw new Error(msg) }

  const r = await rect()
  const clear = async () => { await page.mouse.click(r.x + 30, r.y + r.h - 40); await page.waitForTimeout(150) }

  for (const view of ['perspective', 'ortho']) {
    if (view === 'ortho') {
      await page.evaluate(() => window.__bf.viewportScene.toggleProjection())
      await page.waitForTimeout(800)
      expect(await page.evaluate(() => window.__bf.viewportScene.isOrtho()), 'expected ortho view')
    }
    const c = await centers()
    const xs = c.map((p) => p[0]), ys = c.map((p) => p[1])
    const pad = 70
    // whole box around both, started on empty space (above-left)
    await clear()
    expect((await sel()) === 0, `${view}: clear failed`)
    await drag(Math.min(...xs) - pad, Math.min(...ys) - pad - 40, Math.max(...xs) + pad, Math.max(...ys) + pad)
    const both = await sel()
    console.log(`${view}: marquee over both → ${both} selected`)
    expect(both === 2, `${view}: expected 2 selected, got ${both}`)
    // small box around the second shape only, started right of it (empty space)
    await clear()
    await drag(c[1][0] + 45, c[1][1] - 45, c[1][0] - 8, c[1][1] + 8)
    const one = await page.evaluate(() => window.__bf.getState().selection)
    const second = await page.evaluate(() => window.__bf.getState().doc.rootOrder[1])
    console.log(`${view}: marquee over one → ${JSON.stringify(one)}`)
    expect(one.length === 1 && one[0] === second, `${view}: expected only the second shape selected`)
  }

  // Ctrl+drag over empty space orbits instead of drawing a marquee
  await clear()
  const camBefore = await page.evaluate(() => window.__bf.viewportScene.camera.position.toArray())
  await drag(r.x + 80, r.y + 120, r.x + 300, r.y + 220, ['Control'])
  const camAfter = await page.evaluate(() => window.__bf.viewportScene.camera.position.toArray())
  const moved = Math.hypot(...camAfter.map((v, i) => v - camBefore[i]))
  console.log(`ctrl+drag: camera moved ${moved.toFixed(1)}, selected ${await sel()}`)
  expect(moved > 1, 'ctrl+drag should orbit the camera')
  expect((await sel()) === 0, 'ctrl+drag must not marquee-select')
  console.log('PASS: marquee selection (perspective + ortho), ctrl+drag orbits')
}
