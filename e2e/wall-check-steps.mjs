// E2E steps (hermes/wall-thickness): place a box, squash it to a 30x30x1
// plate, run the Inspector WALL CHECK at 2mm min, assert the stats flag the
// plate and the amber overlay covers exactly the two big faces (z in [0,1]).
export default async function steps(page) {
  const before = await page.evaluate(() => window.__bf.getState().doc.rootOrder.slice())
  await page.locator('.bf-shape-tile[aria-label="Box"]').click()
  await page.waitForTimeout(500)
  const id = await page.evaluate((prev) => {
    const s = window.__bf.getState()
    const fresh = s.doc.rootOrder.filter((x) => !prev.includes(x))
    const nid = fresh.length ? fresh[fresh.length - 1] : s.doc.rootOrder[s.doc.rootOrder.length - 1]
    s.select([nid])
    return nid
  }, before)
  await page.waitForTimeout(300)

  // Squash the box into a 30x30x1 plate through the store.
  await page.evaluate((nid) => {
    window.__bf.getState().updateNode(nid, { size: [30, 30, 1] })
  }, id)
  await page.waitForTimeout(400)

  // Real user path: pick 2mm min wall, click the button in the Inspector.
  await page.locator('[data-bf="wall-check"] select').selectOption('2')
  await page.locator('[data-bf="wall-check"] button', { hasText: 'Check walls' }).click()
  await page.waitForTimeout(800)

  const statsText = await page.locator('[data-bf="wall-check-stats"]').innerText()
  console.log('WALLCHECK STATS TEXT:', statsText)
  if (!/too thin/i.test(statsText)) throw new Error('expected thin-wall warning: ' + statsText)
  if (!/1\.00 mm/.test(statsText)) throw new Error('expected min wall 1.00 mm: ' + statsText)

  const overlay = await page.evaluate(() => {
    const scene = window.__bf.viewportScene
    let found = null
    scene.overlayRoot.traverse((o) => {
      if (o.name === 'wall-check-overlay') {
        const pos = o.geometry.getAttribute('position')
        let zmin = Infinity, zmax = -Infinity
        for (let i = 0; i < pos.count; i++) { const z = pos.getZ(i); if (z < zmin) zmin = z; if (z > zmax) zmax = z }
        found = { tris: pos.count / 3, zmin, zmax, color: o.material.color.getHexString() }
      }
    })
    return found
  })
  console.log('WALLCHECK OVERLAY:', JSON.stringify(overlay))
  if (!overlay || overlay.tris !== 4) throw new Error('expected 4 flagged tris (top+bottom): ' + JSON.stringify(overlay))
  if (overlay.zmax - overlay.zmin > 1.01) throw new Error('overlay z-span wrong (must be the two 1mm-apart faces): ' + JSON.stringify(overlay))
  if (overlay.color !== 'f59e0b') throw new Error('overlay not amber: ' + overlay.color)
  console.log('WALLCHECK node', id, 'OK')
}