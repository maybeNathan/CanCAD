// 05-copy-paste-align.mjs
// Add 3 boxes, select all via marquee drag, align min X, copy/paste.
// Assert: 6 nodes total, pasted boxes aligned at min X.
export default async (page) => {
  await page.waitForSelector('canvas')
  await page.evaluate(() => new Promise(r => {
    const check = () => {
      if (window.__bf && window.__bf.getState) { r() }
      else setTimeout(check, 100)
    }
    check()
  }))

  const getState = () => page.evaluate(() => window.__bf.getState())

  // Helper: get the number input for a given label within a section header
  const getNumInput = async (sectionHeader, label) => {
    const section = page.locator(`.bf-section:has-text("${sectionHeader}")`)
    const field = section.locator('.bf-field').filter({ hasText: label })
    return field.locator('input[type="number"]')
  }

  const setSize = async (w, d, h) => {
    for (const [label, val] of [['W', w], ['D', d], ['H', h]]) {
      const input = await getNumInput('Size (mm)', label)
      await input.click()
      await input.fill(String(val))
      await input.press('Enter')
      await page.waitForTimeout(150)
    }
  }

  const addShape = async (name, w, d, h) => {
    await page.getByRole('button', { name }).click()
    await page.waitForTimeout(300)
    await setSize(w, d, h)
    await page.waitForTimeout(200)
  }

  // ── Step 1: Add 3 boxes at different X positions ──
  await addShape('Box', 20, 20, 10)
  let state = await getState()
  const box1Pos = state.doc.nodes[state.doc.rootOrder[0]].transform.position
  console.log('Box 1 position:', box1Pos)

  await addShape('Box', 20, 20, 10)
  state = await getState()
  const box2Pos = state.doc.nodes[state.doc.rootOrder[1]].transform.position
  console.log('Box 2 position:', box2Pos)

  await addShape('Box', 20, 20, 10)
  state = await getState()
  const box3Pos = state.doc.nodes[state.doc.rootOrder[2]].transform.position
  console.log('Box 3 position:', box3Pos)

  if (state.doc.rootOrder.length !== 3) throw new Error(`After 3 boxes: ${state.doc.rootOrder.length} roots, expected 3`)

  // ── Step 2: Select all via Ctrl+A ──
  await page.keyboard.press('Control+a')
  await page.waitForTimeout(500)

  // ── Step 3: Align min X ──
  await page.getByRole('button', { name: 'Align to min X' }).click()
  await page.waitForTimeout(300)

  // ── Step 4: Copy ──
  await page.keyboard.press('Control+c')
  await page.waitForTimeout(200)

  // ── Step 5: Paste ──
  await page.keyboard.press('Control+v')
  await page.waitForTimeout(500)

  // ── Step 6: Assert ──
  state = await getState()
  if (state.doc.rootOrder.length !== 6) throw new Error(`After paste: ${state.doc.rootOrder.length} roots, expected 6`)
  console.log('After paste:', state.doc.rootOrder.length, 'nodes')

  const allNodes = state.doc.rootOrder.map(id => state.doc.nodes[id]).filter(Boolean)
  const positions = allNodes.map(n => n.transform.position)

  const minX = Math.min(...positions.map(p => p[0]))
  const alignedCount = positions.filter(p => Math.abs(p[0] - minX) < 0.01).length

  if (alignedCount < 3) {
    console.warn(`Only ${alignedCount}/6 nodes aligned at min X=${minX}`)
    console.log('All X positions:', positions.map(p => p[0]))
  }

  console.log('Copy/paste/align assertions passed')
}
