// 13-distribute.mjs
// Add 4 boxes with different widths at X = 0, 13, 50, 61 via the library,
// select all (Ctrl+A), click Distribute X (centers), and assert the centers
// are evenly spaced from window.__bf state.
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

  // Helper: set a number field inside the Inspector by section header + label.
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

  const setPosX = async (x) => {
    const input = await getNumInput('Position (mm)', 'X')
    await input.click()
    await input.fill(String(x))
    await input.press('Enter')
    await page.waitForTimeout(150)
  }

  // Add one box with a given size and X position.
  const addBox = async (w, x) => {
    await page.getByRole('button', { name: 'Box' }).click()
    await page.waitForTimeout(300)
    await setSize(w, 15, 10)
    await setPosX(x)
    await page.waitForTimeout(200)
  }

  // ── Step 1: Add 4 boxes (different widths) at X = 0, 13, 50, 61 ──
  await addBox(10, 0)
  await addBox(14, 13)
  await addBox(18, 50)
  await addBox(22, 61)

  let state = await getState()
  if (state.doc.rootOrder.length !== 4) {
    throw new Error(`Expected 4 boxes, got ${state.doc.rootOrder.length}`)
  }

  // ── Step 2: Select all via Ctrl+A ──
  await page.keyboard.press('Control+a')
  await page.waitForTimeout(500)

  state = await getState()
  if (state.selection.length !== 4) {
    throw new Error(`Expected 4 selected, got ${state.selection.length}`)
  }

  // ── Step 3: Click Distribute X (centers is the default mode) ──
  await page.locator('[data-bf="distribute"] button[title="Distribute X by centers"]').click()
  await page.waitForTimeout(400)

  // ── Step 4: Assert evenly spaced centers from window.__bf state ──
  state = await getState()
  const nodes = state.doc.rootOrder.map(id => state.doc.nodes[id])
  const positions = nodes.map(n => n.transform.position[0]).sort((a, b) => a - b)
  const first = positions[0]
  const last = positions[3]
  const expectedStep = (last - first) / 3

  console.log('Distribute X centers:', positions.join(', '))
  console.log('First:', first, 'Last:', last, 'Step:', expectedStep)

  if (Math.abs(positions[0] - first) > 1e-6) throw new Error('First node should stay put')
  if (Math.abs(positions[3] - last) > 1e-6) throw new Error('Last node should stay put')

  for (let i = 0; i < 4; i++) {
    const expected = first + i * expectedStep
    if (Math.abs(positions[i] - expected) > 0.01) {
      throw new Error(`Node ${i}: expected center ${expected}, got ${positions[i]}`)
    }
  }

  // Sanity: first and last are still 0 and 61 (unchanged).
  if (Math.abs(first - 0) > 0.01) throw new Error(`First center should be 0, got ${first}`)
  if (Math.abs(last - 61) > 0.01) throw new Error(`Last center should be 61, got ${last}`)

  console.log('Distribute X (centers) assertions passed')

  // Frame the result for the screenshot.
  await page.evaluate(() => window.__bf.setView?.('home'))
  await page.waitForTimeout(1200)
  await page.waitForTimeout(400)
}
