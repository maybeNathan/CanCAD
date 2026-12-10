// 19 — Organic join: a cylinder standing on a box, grouped; turning on "Organic join" in the
// Inspector adds a rounded fillet where they meet (more triangles, mesh changes), the bbox is
// unchanged, the radius can be edited, and turning it off restores the hard seam.
export default async (page) => {
  await page.waitForFunction(() => window.__bf?.viewportScene && window.__bf.getState)
  const expect = (c, m) => { if (!c) throw new Error(m) }
  const wait = (ms) => page.waitForTimeout(ms)

  const gid = await page.evaluate(() => {
    const st = window.__bf.getState()
    const a = st.addShape({ kind: 'box', size: [40, 40, 10] })
    const b = window.__bf.getState().addShape({ kind: 'cylinder', size: [16, 16, 20], transform: { position: [0, 0, 10] } })
    window.__bf.getState().select([a, b])
    window.__bf.getState().group()
    return window.__bf.getState().selection[0]
  })
  await wait(800)
  const meshStats = () => page.evaluate((id) => {
    let tris = 0
    window.__bf.viewportScene.scene.traverse((o) => {
      if (o.isMesh && o.userData.nodeId === id) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3
    })
    const bb = window.__bf.worldBBox(id)
    return { tris, size: bb.max.map((v, i) => +(v - bb.min[i]).toFixed(3)) }
  }, gid)
  const settle = async () => {
    await wait(300)
    await page.waitForFunction(() => !/Computing/.test(document.querySelector('[data-bf="organic-join"]')?.innerText || ''), null, { timeout: 30000 })
    await wait(500)
  }

  const plain = await meshStats()
  console.log('plain union:', JSON.stringify(plain))
  const section = page.locator('[data-bf="organic-join"]')
  expect(await section.isVisible(), 'Organic join section should show for a group')

  await page.locator('[data-bf="organic-join-toggle"]').check()
  await settle()
  const joined = await meshStats()
  const blend = await page.evaluate((id) => window.__bf.getState().doc.nodes[id].blend, gid)
  console.log('organic join r=3:', JSON.stringify(joined), 'blend =', JSON.stringify(blend))
  expect(blend && blend.radius === 3, 'group.blend should be { radius: 3 }')
  expect(joined.tris > plain.tris * 1.5, `fillet should add geometry (${plain.tris} → ${joined.tris} tris)`)
  for (let i = 0; i < 3; i++) expect(Math.abs(joined.size[i] - plain.size[i]) < 0.01, 'bbox must not change')
  const sec = await section.boundingBox()
  await page.screenshot({ path: 'shots/acceptance-19-organic-join.png' })

  // edit the radius → recomputed
  const r = page.locator('[data-bf="organic-join-radius"]')
  await r.fill('6'); await r.press('Enter')
  await settle()
  const bigger = await meshStats()
  const rad = await page.evaluate((id) => window.__bf.getState().doc.nodes[id].blend.radius, gid)
  console.log('radius 6:', JSON.stringify(bigger))
  expect(rad === 6, `radius should be 6, got ${rad}`)

  // off → hard seam again
  await page.locator('[data-bf="organic-join-toggle"]').uncheck()
  await settle()
  const off = await meshStats()
  console.log('off:', JSON.stringify(off))
  expect(off.tris === plain.tris, `turning it off should restore the plain union (${off.tris} vs ${plain.tris})`)
  console.log('PASS: organic join on/off, radius edit, bbox unchanged')
}
