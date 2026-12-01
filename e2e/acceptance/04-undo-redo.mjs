// 04-undo-redo.mjs
// Add 3 shapes, delete one, undo twice, redo once.
// Assert node counts at each step.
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
    await page.getByRole('button', { name, exact: true }).click()
    await page.waitForTimeout(300)
    await setSize(w, d, h)
    await page.waitForTimeout(200)
  }

  // ── Step 1: Add 3 shapes ──
  await addShape('Box', 30, 30, 10)
  let state = await getState()
  if (state.doc.rootOrder.length !== 1) throw new Error(`After box: ${state.doc.rootOrder.length} roots, expected 1`)
  console.log('After Box 1:', state.doc.rootOrder.length, 'nodes')

  await addShape('Cylinder', 20, 20, 20)
  state = await getState()
  if (state.doc.rootOrder.length !== 2) throw new Error(`After cylinder: ${state.doc.rootOrder.length} roots, expected 2`)
  console.log('After Cylinder 1:', state.doc.rootOrder.length, 'nodes')

  await addShape('Sphere', 25, 25, 25)
  state = await getState()
  if (state.doc.rootOrder.length !== 3) throw new Error(`After sphere: ${state.doc.rootOrder.length} roots, expected 3`)
  console.log('After Sphere 1:', state.doc.rootOrder.length, 'nodes')

  // ── Step 2: Delete the sphere ──
  const sphereNode = state.doc.nodes[state.doc.rootOrder[2]]
  await page.getByText(sphereNode.name).first().click()
  await page.waitForTimeout(200)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(300)

  state = await getState()
  if (state.doc.rootOrder.length !== 2) throw new Error(`After delete: ${state.doc.rootOrder.length} roots, expected 2`)
  console.log('After delete sphere:', state.doc.rootOrder.length, 'nodes')

  // ── Step 3: Undo twice ──
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  state = await getState()
  if (state.doc.rootOrder.length !== 3) throw new Error(`After undo 1: ${state.doc.rootOrder.length} roots, expected 3`)
  console.log('After undo 1:', state.doc.rootOrder.length, 'nodes')

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  state = await getState()
  if (state.doc.rootOrder.length !== 3) throw new Error(`After undo 2: ${state.doc.rootOrder.length} roots, expected 3`)
  console.log('After undo 2:', state.doc.rootOrder.length, 'nodes')

  // ── Step 4: Redo once ──
  await page.keyboard.press('Control+y')
  await page.waitForTimeout(300)
  state = await getState()
  if (state.doc.rootOrder.length !== 3) throw new Error(`After redo 1: ${state.doc.rootOrder.length} roots, expected 3`)
  console.log('After redo 1:', state.doc.rootOrder.length, 'nodes')

  console.log('Undo/redo assertions passed')
}
