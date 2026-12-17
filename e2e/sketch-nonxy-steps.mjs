// E2E steps: sketch on a NON-XY (custom face) workplane.
// Flow: top view -> place a box -> right view -> Workplane tool -> click the
// box's +X face (sets a custom plane {normal ~ [1,0,0]}) -> Sketch tool ->
// draw a 16x16 rectangle centred on that vertical face.
//
// Env: SKETCH_NONXY_FINISH=1 presses Enter (creates the extruded sketch node,
// verifies its world bbox extends BEYOND the box's +X face) and switches to
// the home view for the "prism off the side" shot. Without it the overlay
// stays active (drawing-on-vertical-plane shot). Both variants end in home
// view so the tilted plane reads clearly in the screenshot.
export default async (page) => {
  await page.waitForTimeout(900)

  // 1. Box on the default XY plane (top view = deterministic centre hit).
  await page.evaluate(() => window.__bf.setViewport('top'))
  await page.waitForTimeout(500)
  const boxId = await page.evaluate(() => window.__bf.placeNewShape('box'))
  if (!boxId) throw new Error('placeNewShape(box) failed')
  const bbox = await page.evaluate((id) => window.__bf.worldBBox(id), boxId)
  console.log('box', boxId, 'bbox', JSON.stringify(bbox))

  // 2. Right view: camera on the +X side, looking at the box's +X face.
  await page.evaluate(() => window.__bf.setViewport('right'))
  await page.waitForTimeout(600) // setView tweens ~200ms

  // 3. Workplane tool, then click the +X face centre.
  await page.evaluate(() => window.__bf.setWorkplaneTool(true))
  await page.waitForTimeout(200)
  const faceXY = await page.evaluate((id) => window.__bf.debugProjectBoxFace(id, 'right'), boxId)
  if (!faceXY) throw new Error('debugProjectBoxFace(right) returned null')
  // NOTE: use the SCENE's canvas rect — the DOM has another (100x100) canvas
  // (view-cube/thumbnail) that querySelector('canvas') grabs first, which put
  // the click outside the viewport. See e2e probe, night log 2026-12-14 cycle 2.
  const off = await page.evaluate(() => {
    const r = window.__bf.viewportScene.canvas.getBoundingClientRect()
    return [r.left, r.top, r.width, r.height]
  })
  const pageX = off[0] + faceXY[0]
  const pageY = off[1] + faceXY[1]
  console.log('face click at page', pageX.toFixed(0), pageY.toFixed(0), 'canvas rect', off.map((v) => v.toFixed(0)).join(','))
  await page.mouse.click(pageX, pageY)
  await page.waitForTimeout(300)

  let wp = await page.evaluate(() => window.__bf.debugWorkplane())
  const n = wp.plane && wp.plane.normal
  const okNormal = n && Math.abs(n[0] - 1) < 0.01 && Math.abs(n[1]) < 0.01 && Math.abs(n[2]) < 0.01
  if (!wp.plane || !okNormal) {
    const ray = await page.evaluate(([x, y]) => window.__bf.debugRayAt(x, y), [pageX, pageY])
    console.log('MISS — debugRayAt:', JSON.stringify(ray), 'workplane:', JSON.stringify(wp))
    throw new Error('workplane click did not set a +X-normal plane: ' + JSON.stringify(wp))
  }
  console.log('workplane plane:', JSON.stringify(wp.plane))

  // 4. Sketch tool on the custom plane; rectangle centred on the face.
  await page.evaluate(() => window.__bf.setSketchTool(true))
  await page.waitForTimeout(250)
  const wp2 = await page.evaluate(() => window.__bf.debugWorkplane())
  if (!wp2.plane) throw new Error('custom plane lost when the sketch tool activated')
  await page.keyboard.press('r')
  await page.waitForTimeout(100)
  const clickUV = async (u, v) => {
    const xy = await page.evaluate(([u, v]) => window.__bf.debugSketchScreen(u, v), [u, v])
    if (!xy) throw new Error(`debugSketchScreen(${u},${v}) returned null`)
    await page.mouse.click(xy[0], xy[1])
    await page.waitForTimeout(150)
  }
  await clickUV(-8, -8)
  await clickUV(8, 8)
  const dbg = await page.evaluate(() => window.__bf.debugSketch())
  console.log('sketch debug:', JSON.stringify(dbg))
  if (!dbg || dbg.strokes !== 1) throw new Error('expected 1 committed stroke, got ' + JSON.stringify(dbg))

  if (process.env.SKETCH_NONXY_FINISH === '1') {
    // 5. Finish -> sketch node extruded along the plane normal (+X).
    await page.keyboard.press('Enter')
    await page.waitForTimeout(900)
    const after = await page.evaluate(() => window.__bf.debugSketch()?.active)
    if (after) throw new Error('sketch tool still active after Enter')
    const res = await page.evaluate((bid) => {
      const nodes = window.__bf.getState().doc.nodes
      let sketchId = null
      for (const id of Object.keys(nodes)) if (nodes[id] && nodes[id].kind === 'sketch') sketchId = id
      if (!sketchId) return { err: 'no sketch node in doc' }
      return { sketchId, sketchBB: window.__bf.worldBBox(sketchId), boxBB: window.__bf.worldBBox(bid) }
    }, boxId)
    console.log('finish result:', JSON.stringify(res))
    if (res.err) throw new Error(res.err)
    if (!(res.sketchBB.max[0] > res.boxBB.max[0] + 1)) {
      throw new Error(
        `sketch extrusion does not extend beyond the box's +X face: sketch.max.x=${res.sketchBB.max[0]} box.max.x=${res.boxBB.max[0]}`,
      )
    }
  }

  // Home view for the screenshot (isometric: the vertical plane reads tilted).
  await page.evaluate(() => window.__bf.setViewport('home'))
  await page.waitForTimeout(700)
  await page.waitForTimeout(300)
}