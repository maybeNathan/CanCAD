// E2E steps: build a box with a cylindrical hole, group them, verify the store.
export default async (page) => {
  // Wait for the shape library to render.
  await page.getByRole('button', { name: 'Box' }).waitFor({ timeout: 15000 })

  // Add a box and a cylinder via the library tiles (smart placement).
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Cylinder' }).click()
  await page.waitForTimeout(500)

  // Select the cylinder via its outliner row (added second → second row).
  await page.locator('.bf-outliner-row').nth(1).click()
  await page.waitForTimeout(300)

  // Set W = 10, D = 10, H = 30 in the Inspector (fill + Enter).
  const fields = page.locator('.bf-section:has(.bf-section-header:text("Size (mm)")) .bf-field')
  const inputs = fields.locator('input[type="number"]')
  await inputs.nth(0).fill('10')
  await inputs.nth(0).press('Enter')
  await page.waitForTimeout(150)
  await inputs.nth(1).fill('10')
  await inputs.nth(1).press('Enter')
  await page.waitForTimeout(150)
  await inputs.nth(2).fill('30')
  await inputs.nth(2).press('Enter')
  await page.waitForTimeout(300)

  // Move the cylinder onto the box's origin so the hole actually pierces it
  // (the library's smart placement spreads shapes apart horizontally).
  await page.evaluate(() => {
    const s = window.__bf.getState()
    const cyl = Object.values(s.doc.nodes).find(n => n.kind === 'cylinder')
    const box = Object.values(s.doc.nodes).find(n => n.kind === 'box')
    if (cyl && box) s.updateNode(cyl.id, { transform: { ...cyl.transform, position: [...box.transform.position] } })
  })
  await page.waitForTimeout(300)

  // Mark the cylinder as a Hole.
  await page.locator('.bf-solid-hole button').filter({ hasText: 'Hole' }).click()
  await page.waitForTimeout(300)

  // Select both nodes via the __bf test hook.
  await page.evaluate(() => {
    const s = window.__bf.getState()
    const ids = Object.keys(s.doc.nodes).filter((id) => s.doc.nodes[id].parentId === null)
    s.select(ids)
  })
  await page.waitForTimeout(200)

  // Click the toolbar Group button.
  await page.getByRole('button', { name: 'Group', exact: true }).click()
  await page.waitForTimeout(500)

  // Assert: exactly one top-level group with 2 children.
  const state = await page.evaluate(() => window.__bf.getState())
  const roots = state.doc.rootOrder.map((id) => state.doc.nodes[id])
  const groups = roots.filter((n) => n.type === 'group')
  if (groups.length !== 1) throw new Error(`Expected 1 group, got ${groups.length}`)
  if (groups[0].children.length !== 2) throw new Error(`Expected 2 children, got ${groups[0].children.length}`)

  // Frame the group from the isometric home view so the cylindrical hole
  // through the box is clearly visible.
  await page.evaluate(() => window.__bf.setViewport?.('home'))
  await page.waitForTimeout(1200)
  await page.waitForTimeout(500)
}
