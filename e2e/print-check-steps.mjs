// E2E steps (hermes/printability): place a sphere on the plate, select it,
// run the Inspector PRINT CHECK, assert stats text + red overlay mesh exists.
export default async function steps(page) {
  const before = await page.evaluate(() => window.__bf.getState().doc.rootOrder.slice())
  await page.locator('.bf-shape-tile[aria-label="Sphere"]').click()
  await page.waitForTimeout(500)
  const id = await page.evaluate((prev) => {
    const s = window.__bf.getState()
    const fresh = s.doc.rootOrder.filter((x) => !prev.includes(x))
    const nid = fresh.length ? fresh[fresh.length - 1] : s.doc.rootOrder[s.doc.rootOrder.length - 1]
    s.select([nid])
    return nid
  }, before)
  await page.waitForTimeout(400)

  // Real user path: click the button in the Inspector section.
  await page.locator('[data-bf="print-check"] button', { hasText: 'Check overhangs' }).click()
  await page.waitForTimeout(800)

  const statsText = await page.locator('[data-bf="print-check-stats"]').innerText()
  console.log('PRINTCHECK STATS TEXT:', statsText)
  if (!/exceeds|printable|supports/i.test(statsText)) throw new Error('bad stats text: ' + statsText)

  const overlay = await page.evaluate(() => {
    const scene = window.__bf.viewportScene
    let found = null
    scene.overlayRoot.traverse((o) => {
      if (o.name === 'print-check-overlay') {
        const pos = o.geometry.getAttribute('position')
        let zmin = Infinity, zmax = -Infinity
        for (let i = 0; i < pos.count; i++) { const z = pos.getZ(i); if (z < zmin) zmin = z; if (z > zmax) zmax = z }
        found = { tris: pos.count / 3, zmin, zmax }
      }
    })
    return found
  })
  console.log('PRINTCHECK OVERLAY:', JSON.stringify(overlay))
  if (!overlay || overlay.tris < 10) throw new Error('overhang overlay missing or too small: ' + JSON.stringify(overlay))
  console.log('PRINTCHECK node', id, 'OK')
}