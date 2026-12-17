// STEPS for the printwall fix render check (fix/printwall branch).
//
//   node scripts/shot.mjs shots/printwall-final.png http://127.0.0.1:5182/
//   STEPS=e2e/printwall-fix-steps.mjs node scripts/shot.mjs shots/printwall-final.png http://127.0.0.1:5182/
//
// 1. Adds a 30x30x20 box whose bottom face is 20 mm ABOVE the workplane, selects
//    it and runs the Inspector PRINT CHECK. The box has no overhangs, so the red
//    overlay must be empty — in particular the bottom face at z = 20 must NOT be
//    red. Shot from below (workplane plate hidden, it would occlude) so the
//    bottom face is actually visible.
// 2. Moves the part and checks the stale overlay + stats line are dropped.
// 3. Runs the WALL CHECK on a dense sphere so the "checked N of M faces"
//    sampling line is exercised.
export default async function steps(page) {
  const overlayState = () =>
    page.evaluate(() => {
      const scene = window.__bf.viewportScene
      let found = null
      scene.overlayRoot.traverse((o) => {
        if (o.name === 'print-check-overlay' || o.name === 'wall-check-overlay') {
          const pos = o.geometry.getAttribute('position')
          let zmin = Infinity, zmax = -Infinity
          for (let i = 0; i < pos.count; i++) {
            const z = pos.getZ(i)
            if (z < zmin) zmin = z
            if (z > zmax) zmax = z
          }
          found = { name: o.name, tris: pos.count / 3, zmin, zmax, color: o.material.color.getHexString() }
        }
      })
      return found
    })

  const statsText = async (sel) => {
    const loc = page.locator(sel)
    return (await loc.count()) ? (await loc.innerText()) : '(no stats line)'
  }

  // ── 1. raised box + print check ────────────────────────────────────────
  const id = await page.evaluate(() => {
    const s = window.__bf.getState()
    // 30x30x20 box, base 20 mm above the workplane.
    return s.addShape({ kind: 'box', size: [30, 30, 20], transform: { position: [0, 0, 20] } })
  })
  await page.waitForTimeout(700)
  console.log('RAISED BOX node', id)

  await page.locator('[data-bf="print-check"] button', { hasText: 'Check overhangs' }).click()
  await page.waitForTimeout(1200)
  console.log('PRINTCHECK STATS:', await statsText('[data-bf="print-check-stats"]'))
  console.log('PRINTCHECK OVERLAY (raised box):', JSON.stringify(await overlayState()))

  // Look at the bottom face: hide the workplane plate (it would occlude) and
  // drop the camera underneath.
  await page.evaluate(() => {
    const scene = window.__bf.viewportScene
    const wp = scene.scene.getObjectByName('workplane')
    if (wp) wp.visible = false
    scene.setView('bottom')
  })
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'shots/printwall-1-raised-box-bottom.png' })
  console.log('saved shots/printwall-1-raised-box-bottom.png')

  await page.evaluate(() => window.__bf.viewportScene.setView('home'))
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'shots/printwall-2-raised-box-home.png' })
  console.log('saved shots/printwall-2-raised-box-home.png')

  // ── 2. stale overlay: move the part, the overlay must go away ──────────
  await page.evaluate((nid) => {
    window.__bf.getState().updateNode(nid, { transform: { position: [60, 0, 20] } })
  }, id)
  await page.waitForTimeout(900)
  const afterMove = await overlayState()
  console.log('PRINTCHECK OVERLAY after moving the part:', JSON.stringify(afterMove))
  console.log('PRINTCHECK STATS after moving the part:', await statsText('[data-bf="print-check-stats"]'))
  await page.screenshot({ path: 'shots/printwall-3-after-move.png' })
  console.log('saved shots/printwall-3-after-move.png')
  if (afterMove) throw new Error('stale print-check overlay survived a move: ' + JSON.stringify(afterMove))
  if ((await statsText('[data-bf="print-check-stats"]')) !== '(no stats line)') {
    throw new Error('stale print-check stats line survived a move')
  }

  // ── 3. wall check on a dense sphere: the sampling line ─────────────────
  const sid = await page.evaluate(() => {
    const s = window.__bf.getState()
    return s.addShape({ kind: 'sphere', size: [40, 40, 40], params: { segments: 128 }, transform: { position: [-60, 0, 0] } })
  })
  await page.waitForTimeout(1500)
  await page.locator('[data-bf="wall-check"] button', { hasText: 'Check walls' }).click()
  await page.waitForTimeout(4000)
  console.log('WALLCHECK STATS:', await statsText('[data-bf="wall-check-stats"]'))
  console.log('WALLCHECK OVERLAY:', JSON.stringify(await overlayState()))
  await page.evaluate(() => {
    const wp = window.__bf.viewportScene.scene.getObjectByName('workplane')
    if (wp) wp.visible = true
    window.__bf.viewportScene.setView('home')
  })
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'shots/printwall-4-wall-check-sampled.png' })
  console.log('saved shots/printwall-4-wall-check-sampled.png')
  console.log('PRINTWALL STEPS OK')
}