// E2E steps: sketch tool on the default XY plane (top view).
// Draws a 40x25 rectangle at (0,0) and a circle at (60,12) r=12.
// Set SKETCH_FINISH=1 to also press Enter (creates the extruded node) —
// used for the "extruded result" screenshot; without it the tool stays
// active so the drawing overlay is what the shot shows.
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

  // Rectangle: tool R, corner (0,0), opposite corner (40,25).
  await page.keyboard.press('r')
  await page.waitForTimeout(100)
  await clickUV(0, 0)
  await clickUV(40, 25)

  // Circle: tool C, centre (60,12), radius point (72,12) → r=12.
  await page.keyboard.press('c')
  await page.waitForTimeout(100)
  await clickUV(60, 12)
  await clickUV(72, 12)

  const dbg = await page.evaluate(() => window.__bf.debugSketch())
  console.log('sketch debug:', JSON.stringify(dbg))
  if (!dbg || dbg.strokes !== 2) throw new Error(`expected 2 committed strokes, got ${JSON.stringify(dbg)}`)

  if (process.env.SKETCH_FINISH === '1') {
    await page.keyboard.press('Enter')
    await page.waitForTimeout(800)
    const after = await page.evaluate(() => window.__bf.debugSketch()?.active)
    console.log('after finish, sketch tool active:', after)
    if (after) throw new Error('sketch tool still active after Enter')
  }
  await page.waitForTimeout(300)
}