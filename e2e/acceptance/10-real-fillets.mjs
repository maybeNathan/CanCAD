// 10 — REAL edge fillets through OpenCascade (no fakes): Inspector quick-select + edge picker.
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

export default async (page) => {
  await page.waitForSelector('canvas')
  await page.waitForFunction(() => !!window.__bf)
  await page.getByRole('button', { name: 'Box' }).first().click()
  await wait(500)
  const id = await page.evaluate(() => window.__bf.getState().selection[0])
  if (!id) throw new Error('box not selected after adding')

  const meshVerts = () => page.evaluate((nid) => {
    let n = 0
    window.__bf.viewportScene.scene.traverse((o) => { if (o.isMesh && o.userData.nodeId === nid) n += o.geometry.attributes.position.count })
    return n
  }, id)
  const settle = async (label) => {
    // wait for the B-rep worker (first call boots OpenCascade, ~0.5–2 s)
    const t0 = Date.now()
    await wait(300) // let the job register before checking
    await page.waitForFunction(() => !/computing (shell \+ )?fillets/i.test(document.body.innerText), null, { timeout: 60000 })
    await wait(400)
    const err = await page.evaluate(() => document.body.innerText.match(/(Fillet|Chamfer)[^\n]*failed[^\n]*/)?.[0] || '')
    if (err) throw new Error(`${label}: ${err}`)
    console.log(`${label}: settled in ${Date.now() - t0} ms`)
  }
  const plainVerts = await meshVerts()

  // 1) Quick-select: round all TOP edges, r = 3
  await page.getByRole('button', { name: /Fillet edges/ }).click()
  await wait(1500)
  await page.getByRole('button', { name: 'Top', exact: true }).click()
  const radius = page.locator('.bf-fillet-draft input[type="number"]').first()
  await radius.fill('3'); await radius.press('Enter')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await settle('top fillet')
  const st1 = await page.evaluate((nid) => window.__bf.getState().doc.nodes[nid].fillets, id)
  if (!st1 || st1.length !== 1 || st1[0].edges.kind !== 'top' || st1[0].radius !== 3) throw new Error(`fillet feature not stored: ${JSON.stringify(st1)}`)
  const filletVerts = await meshVerts()
  if (!(filletVerts > plainVerts * 3)) throw new Error(`mesh did not change to a filleted one (${plainVerts} → ${filletVerts} verts)`)
  const bb = await page.evaluate(() => window.__bf.groupBox?.())
  console.log(`top fillet OK: ${plainVerts} → ${filletVerts} verts; bbox ${JSON.stringify(bb)}`)

  // 2) Edge picker: pick ONE vertical edge and chamfer it 2 mm
  await page.getByRole('button', { name: /Fillet edges/ }).click()
  await page.waitForFunction(() => (window.__bf.debugEdgePick?.()?.edgeCount || 0) > 0, null, { timeout: 30000 })
  const info = await page.evaluate(() => window.__bf.debugEdgePick())
  console.log(`picker shows ${info.edgeCount} edges (box with rounded top has more than 12)`)
  const cb = await page.locator('canvas').nth(1).boundingBox()
  // click the visible edge closest to the canvas centre-bottom
  const target = info.edges.reduce((a, e) => (Math.abs(e.x - cb.width / 2) + Math.abs(e.y - cb.height * 0.6) < Math.abs(a.x - cb.width / 2) + Math.abs(a.y - cb.height * 0.6) ? e : a))
  await page.mouse.move(cb.x + target.x, cb.y + target.y)
  await page.mouse.click(cb.x + target.x, cb.y + target.y)
  await wait(300)
  const sel = await page.evaluate(() => window.__bf.debugEdgePick().selected)
  if (sel.length !== 1) throw new Error(`expected 1 picked edge, got ${JSON.stringify(sel)}`)
  await page.screenshot({ path: 'shots/acceptance-10-edge-pick.png' })
  await page.getByRole('button', { name: 'Chamfer', exact: true }).click()
  const r2 = page.locator('.bf-fillet-draft input[type="number"]').first()
  await r2.fill('1'); await r2.press('Enter')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await settle('picked chamfer')
  const st2 = await page.evaluate((nid) => window.__bf.getState().doc.nodes[nid].fillets, id)
  if (st2.length !== 2 || st2[1].edges.kind !== 'refs' || st2[1].edges.refs.length !== 1) throw new Error(`picked fillet not stored: ${JSON.stringify(st2)}`)
  console.log('picked chamfer OK')
  await page.evaluate(() => { window.__bf.getState().clearSelection(); window.__bf.setView?.('home') })
  await wait(800)
}
