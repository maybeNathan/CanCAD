// 01-box-with-hole.mjs
// Click Box tile, click Cylinder tile, select cylinder via outliner,
// set its size/position in Inspector, toggle Hole, Ctrl+A, Group.
// Assert: 1 group with 2 children, cylinder child has hole:true.
export default async (page) => {
  await page.waitForSelector('canvas')
  await page.evaluate(() => new Promise(r => {
    const check = () => {
      if (window.__bf && window.__bf.getState) { r() }
      else setTimeout(check, 100)
    }
    check()
  }))

  // Helper: get the number input for a given label within a section header
  // Sections are: "Size (mm)", "Position (mm)", "Rotation (deg)"
  const getNumInput = async (sectionHeader, label) => {
    // Find the section div, then the bf-field within it that has the label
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

  const setPos = async (x, y, z) => {
    for (const [label, val] of [['X', x], ['Y', y], ['Z', z]]) {
      const input = await getNumInput('Position (mm)', label)
      await input.click()
      await input.fill(String(val))
      await input.press('Enter')
      await page.waitForTimeout(150)
    }
  }

  // 1. Click Box tile
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(300)

  // 2. Click Cylinder tile
  await page.getByRole('button', { name: 'Cylinder' }).click()
  await page.waitForTimeout(300)

  // 3. Read box position from state
  const state1 = await page.evaluate(() => window.__bf.getState())
  const boxId = state1.doc.rootOrder[0]
  const boxPos = state1.doc.nodes[boxId].transform.position
  console.log('Box ID:', boxId, 'Position:', boxPos)

  // 4. Select cylinder via outliner row
  const cylName = state1.doc.rootOrder[1]
    ? state1.doc.nodes[state1.doc.rootOrder[1]]?.name || 'Cylinder 1'
    : 'Cylinder 1'
  const cylRow = page.getByText(cylName).first()
  await cylRow.click()
  await page.waitForTimeout(200)

  // 5. Set W=10, D=10, H=30 in Inspector
  await setSize(10, 10, 30)

  // 6. Set position: X=boxX, Y=boxY, Z=-5
  const [bx, by] = boxPos
  await setPos(bx, by, -5)

  // 7. Click Hole toggle in Inspector (exact match to distinguish from toolbar button)
  const holeBtn = page.getByRole('button', { name: 'Hole', exact: true })
  await holeBtn.click()
  await page.waitForTimeout(300)

  // 8. Ctrl+A (select all)
  await page.keyboard.press('Control+a')
  await page.waitForTimeout(200)

  // 9. Click toolbar Group button
  await page.getByRole('button', { name: 'Group (Ctrl+G)' }).click()
  await page.waitForTimeout(500)

  // 10. Assert
  const state2 = await page.evaluate(() => window.__bf.getState())
  const root = state2.doc.rootOrder
  if (root.length !== 1) throw new Error(`Expected 1 top-level node, got ${root.length}`)
  const groupNode = state2.doc.nodes[root[0]]
  if (groupNode.type !== 'group') throw new Error(`Top-level node is not a group, got ${groupNode.type}`)
  if (groupNode.children.length !== 2) throw new Error(`Group has ${groupNode.children.length} children, expected 2`)

  // Check that one child is the cylinder with hole:true
  const cylChild = groupNode.children.find(id => {
    const n = state2.doc.nodes[id]
    return n && n.type === 'shape' && n.kind === 'cylinder' && n.hole === true
  })
  if (!cylChild) throw new Error('Cylinder child not found or hole:false')

  console.log('Group:', groupNode.name, 'Children:', groupNode.children)
  console.log('Cylinder child:', cylChild, 'hole:', state2.doc.nodes[cylChild].hole)
}
