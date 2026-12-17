// E2E steps: sketch re-entry (double-click edit).
// 1. Draw rect (0,0)-(40,25) + circle (60,12,r12), press Enter -> node created.
// 2. Double-click the extruded solid -> overlay re-enters with 2 preloaded strokes.
// 3. Press Enter -> spec replaced in place, tool deactivates.
export default async (page) => {
  await page.waitForTimeout(900)
  await page.evaluate(() => window.__bf.setViewport?.('top'))
  await page.waitForTimeout(400)
  await page.evaluate(() => window.__bf.setSketchTool(true))
  await page.waitForTimeout(250)

  const clickUV = async (u, v) => {
    const xy = await page.evaluate(([u, v]) => window.__bf.debugSketchScreen(u, v), [u, v])
    if (!xy) throw new Error(`debugSketchScreen(${u},${v}) returned null`)
    await page.mouse.click(xy[0], xy[1])
    await page.waitForTimeout(150)
  }

  await page.keyboard.press('r')
  await page.waitForTimeout(100)
  await clickUV(0, 0)
  await clickUV(40, 25)
  await page.keyboard.press('c')
  await page.waitForTimeout(100)
  await clickUV(60, 12)
  await clickUV(72, 12)

  let dbg = await page.evaluate(() => window.__bf.debugSketch())
  if (!dbg || dbg.strokes !== 2) throw new Error('expected 2 strokes: ' + JSON.stringify(dbg))

  await page.keyboard.press('Enter')
  await page.waitForTimeout(900)
  dbg = await page.evaluate(() => window.__bf.debugSketch())
  if (dbg.active) throw new Error('tool still active after first finish')

  // Real user path: double-click the extruded solid (centre of the rect, top view).
  const xy = await page.evaluate(() => window.__bf.debugSketchScreen(20, 12))
  if (!xy) throw new Error('debugSketchScreen(20,12) returned null')
  await page.mouse.dblclick(xy[0], xy[1])
  await page.waitForTimeout(400)
  dbg = await page.evaluate(() => window.__bf.debugSketch())
  console.log('after dblclick:', JSON.stringify(dbg))
  if (!dbg.active) throw new Error('double-click did not re-enter edit mode: ' + JSON.stringify(dbg))
  if (!dbg.editing) throw new Error('re-entry without editing id: ' + JSON.stringify(dbg))
  if (dbg.strokes !== 2) throw new Error('expected 2 preloaded strokes, got: ' + JSON.stringify(dbg))

  // Re-finish: replaces the spec in place, deactivates.
  await page.keyboard.press('Enter')
  await page.waitForTimeout(700)
  const after = await page.evaluate(() => window.__bf.debugSketch())
  console.log('after re-finish:', JSON.stringify(after))
  if (after.active) throw new Error('tool still active after re-finish')

  // Re-enter once more (same edit() path via debug hook) and LEAVE the overlay
  // open so the screenshot shows preloaded strokes in edit mode.
  const id2 = await page.evaluate(() => window.__bf.debugSketchReenter())
  if (!id2) throw new Error('second re-enter found no sketch node')
  await page.waitForTimeout(400)
  const fin = await page.evaluate(() => window.__bf.debugSketch())
  console.log('final (edit mode, for screenshot):', JSON.stringify(fin))
  if (!fin.active || fin.strokes !== 2 || fin.editing !== id2) {
    throw new Error('final edit-mode state wrong: ' + JSON.stringify(fin))
  }
  console.log('RE-ENTRY E2E OK')
}