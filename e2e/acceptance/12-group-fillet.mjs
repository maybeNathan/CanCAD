// 12 — Fillets on a GROUP's combined boolean geometry (Tinkercad's "round the rim
// of a hole" pain point). Box 40×40×15 + cylinder hole 15×15×30 (centered), grouped;
// open the edge picker on the group, pick the hole's TOP circular rim edge (the
// picker edge whose mid is closest to world (10, 0, 15)), chamfer it 1.5 mm, and
// assert the group mesh vertex count grows with no error.
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const HOLE_CX = 10 // box center (5,0) + hole offset (5,0)
const HOLE_R = 7.5
const TARGET_X = HOLE_CX + HOLE_R // 17.5 — the rim's +X point on the box top (z = 15)

export default async (page) => {
  await page.waitForSelector('canvas')
  await page.waitForFunction(() => !!window.__bf)

  // ── Build the group: box 40×40×15 centered (5,0), hole cylinder 15 dia × 30 at (10,0,-5) ──
  await page.evaluate(() => {
    const st = window.__bf.getState()
    st.newDoc()
    // Add via the store (like the UI quick-add buttons) — addShape creates the node with a fresh id.
    const boxId = st.addShape({ kind: 'box', name: 'Box 1', size: [40, 40, 15], transform: { position: [5, 0, 0], rotation: [0, 0, 0] }, hole: false })
    const cylId = st.addShape({ kind: 'cylinder', name: 'Cylinder 1', size: [15, 15, 30], transform: { position: [10, 0, -5], rotation: [0, 0, 0] }, hole: true })
    // group() groups the current selection.
    st.select([boxId, cylId])
    st.group()
  })
  const state1 = await page.evaluate(() => window.__bf.getState())
  const groupId = state1.doc.rootOrder.find((id) => state1.doc.nodes[id]?.type === 'group')
  if (!groupId) throw new Error('group not created')
  await page.evaluate((gid) => window.__bf.getState().select([gid]), groupId)
  await wait(300)

  // ── Mesh vertex count for the group ──
  const meshVerts = () => page.evaluate((nid) => {
    let n = 0
    window.__bf.viewportScene.scene.traverse((o) => { if (o.isMesh && o.userData.nodeId === nid) n += o.geometry.attributes.position.count })
    return n
  }, groupId)
  const settle = async (label) => {
    const t0 = Date.now()
    await page.waitForFunction(() => !document.body.innerText.includes('Computing fillets') && !document.body.innerText.includes('computing fillets'), null, { timeout: 90000 })
    await wait(400)
    const err = await page.evaluate(() => document.body.innerText.match(/(Fillet|Chamfer)[^\n]*failed[^\n]*/)?.[0] || '')
    if (err) throw new Error(`${label}: ${err}`)
    console.log(`${label}: settled in ${Date.now() - t0} ms`)
  }
  const plainVerts = await meshVerts()
  console.log(`group pre-fillet mesh: ${plainVerts} verts`)

  // ── Open the picker on the group (Inspector FILLETS section) ──
  await page.getByRole('button', { name: /Fillet edges/ }).click()
  await page.waitForFunction(() => (window.__bf.debugEdgePick?.()?.edgeCount || 0) > 0, null, { timeout: 30000 })
  const pick = await page.evaluate(() => window.__bf.debugEdgePick())
  if (pick.nodeId !== groupId) throw new Error(`picker opened on ${pick.nodeId}, expected group ${groupId}`)
  console.log(`group picker: ${pick.edgeCount} edges on combined geometry`)

  // ── Pick the hole's TOP circular rim edge: nearest world mid to (17.5, 0, 15) ──
  const info = await page.evaluate((targetX) => {
    const d = window.__bf.debugEdgePick()
    const cam = window.__bf.viewportScene.camera
    const cv = window.__bf.viewportScene.canvas
    const rect = cv.getBoundingClientRect()
    cam.updateMatrixWorld(true)
    const MI = cam.matrixWorldInverse.elements
    const PJ = cam.projectionMatrix.elements
    // Manual 4x4 multiply (column-major) — no THREE import needed in the page.
    const project = (v) => {
      let x = MI[0]*v[0] + MI[4]*v[1] + MI[8]*v[2] + MI[12]
      let y = MI[1]*v[0] + MI[5]*v[1] + MI[9]*v[2] + MI[13]
      let z = MI[2]*v[0] + MI[6]*v[1] + MI[10]*v[2] + MI[14]
      let w = MI[3]*v[0] + MI[7]*v[1] + MI[11]*v[2] + MI[15]
      let cx = PJ[0]*x + PJ[4]*y + PJ[8]*z + PJ[12]*w
      let cy = PJ[1]*x + PJ[5]*y + PJ[9]*z + PJ[13]*w
      return [((cx / w + 1) / 2) * rect.width, ((1 - cy / w) / 2) * rect.height]
    }
    const [tx, ty] = project([targetX, 0, 15])
    let best = -1, bestD = Infinity
    d.edges.forEach((e) => {
      const [sx, sy] = project(e.worldMid)
      const dd = Math.hypot(sx - tx, sy - ty)
      if (dd < bestD) { bestD = dd; best = e.index }
    })
    window.__bf.debugEdgePick([best])
    return { best, screenDist: bestD }
  }, TARGET_X)
  const sel = await page.evaluate(() => window.__bf.debugEdgePick().selected)
  if (sel.length !== 1 || sel[0] !== info.best) throw new Error(`edge pick failed: ${JSON.stringify({ sel, best: info.best })}`)
  console.log(`picked group edge #${info.best} (screen dist ${Math.round(info.screenDist)} px) → hole top rim`)

  // ── Chamfer 1.5 mm, apply ──
  await page.getByRole('button', { name: 'Chamfer', exact: true }).click()
  const radius = page.locator('.bf-fillet-draft input[type="number"]').first()
  await radius.fill('1.5'); await radius.press('Enter')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await settle('group chamfer')

  const st = await page.evaluate((gid) => window.__bf.getState().doc.nodes[gid].fillets, groupId)
  if (!st || st.length !== 1 || st[0].edges.kind !== 'refs' || st[0].edges.refs.length !== 1 || st[0].radius !== 1.5 || st[0].style !== 'chamfer') {
    throw new Error(`group fillet not stored correctly: ${JSON.stringify(st)}`)
  }
  const filletVerts = await meshVerts()
  if (!(filletVerts > plainVerts)) throw new Error(`group mesh did not grow (${plainVerts} → ${filletVerts} verts)`)
  console.log(`group chamfer OK: ${plainVerts} → ${filletVerts} verts`)

  // ── Screenshot with the chamfered rim visible ──
  await page.evaluate((gid) => {
    const s = window.__bf.getState()
    s.clearSelection()
    s.select([gid])
    window.__bf.viewportScene.setView('home')
  }, groupId)
  await wait(300)
  await page.screenshot({ path: 'shots/acceptance-12-group-fillet.png' })
  console.log('screenshot saved')
}
